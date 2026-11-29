import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { buildXlsx } from '@dentsupply/ingestion/testing';
import {
  createTestApp,
  resetDatabase,
  WEB_ORIGIN,
  type TestApp,
} from '../support/app.js';
import {
  addMember,
  createClinic,
  signedInUser,
  type Actor,
} from '../support/clinics.js';
import { supplierUser } from '../support/suppliers.js';
import { fixture, runWorker, upload } from '../support/lists.js';

const MB = 1024 * 1024;
const CSV = 'Producto,Cantidad\nGuantes nitrilo M,3\n';
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

describe('HU-016 Carga', () => {
  let t: TestApp;
  let owner: Actor;
  let clinicAdmin: Actor;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDatabase(t.prisma);
    t.storage.objects.clear();
    owner = await signedInUser(t, { name: 'Dra. Dueña' });
    clinicAdmin = await signedInUser(t, { name: 'Dr. Admin' });
    const clinicId = await createClinic(clinicAdmin);
    await addMember(t, clinicAdmin, clinicId, owner, 'MEMBER');
  });

  const lists = () => t.prisma.productList.count();

  describe('Carga válida', () => {
    it('un archivo aceptado se guarda en almacenamiento privado, crea un borrador y se encola', async () => {
      const res = await upload(owner, t, {
        name: 'pedido.csv',
        bytes: CSV,
      }).expect(201);
      expect(res.body.list).toMatchObject({
        name: 'pedido.csv',
        status: 'UPLOADED',
        format: 'CSV',
      });
      const row = await t.prisma.productList.findUniqueOrThrow({
        where: { id: res.body.list.id },
      });
      expect(row.ownerId).toBe(owner.userId);
      expect(t.storage.objects.has(row.storageKey)).toBe(true);
      // La clave no deriva del nombre del archivo.
      expect(row.storageKey).not.toContain('pedido');
      expect(
        await t.prisma.listProcessingRequest.count({
          where: { listId: row.id },
        }),
      ).toBe(1);
      expect(row.activeRequestId).not.toBeNull();
    });

    it('acepta exactamente 10 MB', async () => {
      const bytes = Buffer.alloc(10 * MB);
      Buffer.from(PNG_SIG).copy(bytes);
      await upload(owner, t, { name: 'foto.png', bytes }).expect(201);
    });

    it('texto pegado de hasta 20.000 caracteres', async () => {
      const text = 'Guantes nitrilo M - 3\n'.repeat(900).slice(0, 20_000);
      const res = await owner.req('post', '/lists/text', { text }).expect(201);
      expect(res.body.list).toMatchObject({
        format: 'TEXT',
        status: 'UPLOADED',
      });
      expect(t.storage.objects.size).toBe(1);
    });

    it('rechaza más de 20.000 caracteres de texto', async () => {
      const res = await owner
        .req('post', '/lists/text', { text: 'a'.repeat(20_001) })
        .expect(422);
      expect(res.body.code).toBe('TEXT_TOO_LONG');
      expect(await lists()).toBe(0);
    });
  });

  describe('Formato verificado por contenido', () => {
    it('un ejecutable renombrado a .pdf se rechaza sin guardarlo', async () => {
      const exe = Buffer.from([0x4d, 0x5a, 0x90, 0, 3, 0, 0, 0, 4, 0, 0, 0]);
      const res = await upload(owner, t, {
        name: 'lista.pdf',
        bytes: exe,
      }).expect(422);
      expect(res.body.code).toBe('FORMAT_MISMATCH');
      expect(res.body.message).toContain('formato');
      expect(await lists()).toBe(0);
      expect(t.storage.objects.size).toBe(0);
    });
  });

  describe('Archivo no aceptado', () => {
    it.each([
      [
        'otro formato',
        'lista.docx',
        Buffer.from(CSV),
        415,
        'UNSUPPORTED_FORMAT',
      ],
      [
        'más de 10 MB',
        'foto.png',
        Buffer.concat([Buffer.from(PNG_SIG), Buffer.alloc(10 * MB)]),
        413,
        'FILE_TOO_LARGE',
      ],
      [
        'planilla con macros',
        'lista.xlsx',
        Buffer.from(
          buildXlsx([{ name: 'H', rows: [['Producto'], ['A']] }], {
            macros: true,
          }),
        ),
        422,
        'MACROS_NOT_ALLOWED',
      ],
      [
        'planilla protegida con contraseña',
        'lista.xlsx',
        Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]),
        422,
        'PASSWORD_PROTECTED',
      ],
      [
        'PDF protegido con contraseña',
        'lista.pdf',
        fixture('protegido.pdf'),
        422,
        'PASSWORD_PROTECTED',
      ],
    ])(
      'rechaza %s con el motivo y no guarda nada',
      async (_n, name, bytes, status, code) => {
        const res = await upload(owner, t, { name, bytes }).expect(status);
        expect(res.body.code).toBe(code);
        expect(await lists()).toBe(0);
        expect(t.storage.objects.size).toBe(0);
      },
    );
  });

  describe('Archivo malicioso o desproporcionado', () => {
    it('una planilla que se expande a más de 50 MB queda con error explicado, sin inflarla', async () => {
      const bomb = Buffer.from(
        buildXlsx(
          [
            {
              name: 'H',
              rows: [
                ['Producto', 'Cantidad'],
                ['A', 1],
              ],
            },
          ],
          {
            extraEntries: { 'xl/media/bomb.bin': new Uint8Array(51 * MB) },
          },
        ),
      );
      const res = await upload(owner, t, {
        name: 'bomba.xlsx',
        bytes: bomb,
      }).expect(201);
      const [outcome] = await runWorker(t);
      expect(outcome).toMatchObject({
        status: 'failed',
        code: 'SPREADSHEET_TOO_LARGE',
      });
      const detail = await owner
        .req('get', `/lists/${res.body.list.id}`)
        .expect(200);
      expect(detail.body.list.status).toBe('FAILED');
      expect(detail.body.list.failure.message).toContain('50 MB');
    });

    it('una imagen de más de 40 megapíxeles se detiene antes de decodificarla', async () => {
      const png = Buffer.alloc(32);
      Buffer.from(PNG_SIG).copy(png);
      png.writeUInt32BE(8000, 16);
      png.writeUInt32BE(5001, 20);
      const res = await upload(owner, t, {
        name: 'enorme.png',
        bytes: png,
      }).expect(201);
      const [outcome] = await runWorker(t);
      expect(outcome).toMatchObject({
        status: 'failed',
        code: 'IMAGE_TOO_LARGE',
      });
      const detail = await owner
        .req('get', `/lists/${res.body.list.id}`)
        .expect(200);
      expect(detail.body.list.failure.code).toBe('IMAGE_TOO_LARGE');
    });

    it('una lista de más de 500 ítems queda con error explicado', async () => {
      const text = Array.from({ length: 501 }, (_, i) => `i${i} - 1`).join(
        '\n',
      );
      const res = await owner.req('post', '/lists/text', { text }).expect(201);
      const [outcome] = await runWorker(t);
      expect(outcome).toMatchObject({
        status: 'failed',
        code: 'TOO_MANY_ITEMS',
      });
      expect(
        await t.prisma.productListItem.count({
          where: { listId: res.body.list.id },
        }),
      ).toBe(0);
    });
  });

  describe('Almacenamiento privado y descarga del original', () => {
    it('otro usuario, incluido el ADMIN de su clínica, recibe 404 en la lista y en su archivo', async () => {
      const res = await upload(owner, t, {
        name: 'pedido.csv',
        bytes: CSV,
      }).expect(201);
      const id = res.body.list.id as string;
      for (const path of [`/lists/${id}`, `/lists/${id}/file`]) {
        const asAdmin = await clinicAdmin.req('get', path);
        const missing = await clinicAdmin.req(
          'get',
          path.replace(id, '5b8c2c3e-0000-4000-8000-000000000000'),
        );
        expect(asAdmin.status).toBe(404);
        expect(asAdmin.body).toEqual(missing.body);
      }
      const listing = await clinicAdmin.req('get', '/lists').expect(200);
      expect(listing.body.lists).toEqual([]);
    });

    it('el titular recibe un enlace firmado que vence a los 5 minutos', async () => {
      const res = await upload(owner, t, {
        name: 'pedido.csv',
        bytes: CSV,
      }).expect(201);
      const before = Date.now();
      const link = await owner
        .req('get', `/lists/${res.body.list.id}/file`)
        .expect(200);
      expect(link.body.url).toContain('X-Amz-Expires=300');
      const expires = new Date(link.body.expiresAt).getTime();
      expect(expires - before).toBeGreaterThan(299_000);
      expect(expires - before).toBeLessThan(302_000);
    });

    it('no se emite ningún enlace a quien no es el titular', async () => {
      const res = await upload(owner, t, {
        name: 'pedido.csv',
        bytes: CSV,
      }).expect(201);
      const stolen = await clinicAdmin.req(
        'get',
        `/lists/${res.body.list.id}/file`,
      );
      expect(stolen.status).toBe(404);
      expect(JSON.stringify(stolen.body)).not.toContain('storage.test');
    });
  });

  describe('Eliminación', () => {
    it('borra la lista, sus ítems y su archivo, sin recuperación', async () => {
      const res = await upload(owner, t, {
        name: 'pedido.csv',
        bytes: CSV,
      }).expect(201);
      const id = res.body.list.id as string;
      await runWorker(t);
      expect(
        await t.prisma.productListItem.count({ where: { listId: id } }),
      ).toBe(1);
      await owner.req('delete', `/lists/${id}`).expect(204);
      expect(await lists()).toBe(0);
      expect(await t.prisma.productListItem.count()).toBe(0);
      expect(t.storage.objects.size).toBe(0);
      expect(await t.prisma.storageDeletion.count()).toBe(0);
      await owner.req('get', `/lists/${id}`).expect(404);
    });

    it('si el almacenamiento falla al borrar, el archivo se reintenta después', async () => {
      const res = await upload(owner, t, {
        name: 'pedido.csv',
        bytes: CSV,
      }).expect(201);
      t.storage.failing.delete = true;
      await owner.req('delete', `/lists/${res.body.list.id}`).expect(204);
      expect(await lists()).toBe(0);
      expect(t.storage.objects.size).toBe(1);
      expect(await t.prisma.storageDeletion.count()).toBe(1);
      t.storage.failing.delete = false;
      const { ListMaintenance } = await import('@dentsupply/ingestion');
      const result = await new ListMaintenance({
        prisma: t.prisma,
        storage: t.storage,
      }).sweep();
      expect(result.filesDeleted).toBe(1);
      expect(t.storage.objects.size).toBe(0);
    });

    it('otro usuario no puede eliminarla', async () => {
      const res = await upload(owner, t, {
        name: 'pedido.csv',
        bytes: CSV,
      }).expect(201);
      await clinicAdmin.req('delete', `/lists/${res.body.list.id}`).expect(404);
      expect(await lists()).toBe(1);
      expect(t.storage.objects.size).toBe(1);
    });
  });

  describe('Cuenta no autorizada', () => {
    it('una cuenta SUPPLIER no puede cargar listas', async () => {
      const supplier = await supplierUser(t);
      const res = await upload(supplier, t, { name: 'pedido.csv', bytes: CSV });
      expect(res.status).toBe(403);
      expect(
        (await supplier.req('post', '/lists/text', { text: 'x' })).status,
      ).toBe(403);
      expect(await lists()).toBe(0);
    });

    it('un visitante anónimo no puede cargar listas', async () => {
      const res = await t
        .http()
        .post('/lists')
        .set('Origin', WEB_ORIGIN)
        .attach('file', Buffer.from(CSV), 'pedido.csv');
      expect(res.status).toBe(401);
      expect(
        (
          await t
            .http()
            .post('/lists/text')
            .set('Origin', WEB_ORIGIN)
            .send({ text: 'x' })
        ).status,
      ).toBe(401);
      expect(await lists()).toBe(0);
    });
  });

  describe('Nombre de la lista (HU-022)', () => {
    it('usa el nombre del archivo, o «Lista del <fecha>» si es texto pegado, y se puede renombrar', async () => {
      const file = await upload(owner, t, {
        name: 'pedido marzo.csv',
        bytes: CSV,
      }).expect(201);
      expect(file.body.list.name).toBe('pedido marzo.csv');
      const text = await owner
        .req('post', '/lists/text', { text: 'guantes - 2' })
        .expect(201);
      expect(text.body.list.name).toMatch(/^Lista del \d{2}-\d{2}-\d{4}$/);
      await owner
        .req('patch', `/lists/${text.body.list.id}`, { name: 'Mi pedido' })
        .expect(200);
      const detail = await owner
        .req('get', `/lists/${text.body.list.id}`)
        .expect(200);
      expect(detail.body.list.name).toBe('Mi pedido');
      await clinicAdmin
        .req('patch', `/lists/${text.body.list.id}`, { name: 'x' })
        .expect(404);
    });
  });
});
