import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { PdfReader } from '@dentsupply/ingestion';
import { FakeOcr } from '@dentsupply/ingestion/testing';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import {
  addMember,
  createClinic,
  signedInUser,
  type Actor,
} from '../support/clinics.js';
import {
  listFromText,
  processor,
  runSearches,
  runWorker,
  upload,
} from '../support/lists.js';
import { seedWorld } from '../search/support.js';

interface ItemBody {
  id: string;
  version: number;
  description: string;
}

describe('HU-021 Confirmación y HU-022 Historial', () => {
  let t: TestApp;
  let owner: Actor;
  let admin: Actor;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDatabase(t.prisma);
    t.storage.objects.clear();
    await seedWorld(t);
    owner = await signedInUser(t, { name: 'Dra. Dueña' });
    admin = await signedInUser(t, { name: 'Dr. Admin' });
    const clinicId = await createClinic(admin);
    await addMember(t, admin, clinicId, owner, 'MEMBER');
  });

  const open = async (id: string) =>
    (await owner.req('get', `/lists/${id}`).expect(200)).body as {
      list: {
        status: string;
        versionCount: number;
        latestVersion: number | null;
      };
      items: ItemBody[];
      warnings: { id: string }[];
    };

  describe('Confirmación explícita de la lista completa', () => {
    it('una lista sin pendientes pasa a CONFIRMED y queda congelada como versión inmutable con fecha', async () => {
      const id = await listFromText(
        owner,
        t,
        'Resina Ejemplo Flow A2 - 2\nAnestesia Ejemplo - 1',
      );
      const res = await owner.req('post', `/lists/${id}/confirm`).expect(201);
      expect(res.body.version).toMatchObject({
        number: 1,
        itemCount: 2,
        readOnly: true,
      });
      expect(new Date(res.body.version.confirmedAt).getTime()).toBeGreaterThan(
        0,
      );
      expect((await open(id)).list.status).toBe('CONFIRMED');

      // Inmutable también frente a quien escriba directo en la base.
      await expect(
        t.prisma.productListVersionItem.updateMany({
          data: { description: 'cambiado' },
        }),
      ).rejects.toThrow();
      await expect(
        t.prisma.productListVersion.updateMany({ data: { itemCount: 99 } }),
      ).rejects.toThrow();
    });
  });

  describe('Confirmación bloqueada por pendientes', () => {
    it('indica cuántos ítems faltan y cuáles son, y la lista sigue en borrador', async () => {
      const id = await listFromText(owner, t, 'a - 1\nb sin cantidad\nc 2-3');
      const res = await owner.req('post', `/lists/${id}/confirm`);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('CONFIRMATION_BLOCKED');
      expect(res.body.pendingCount).toBe(2);
      expect(res.body.message).toContain('2');
      expect(
        res.body.items.map((i: { position: number }) => i.position),
      ).toEqual([2, 3]);
      expect(res.body.items[0].problems).toContain('MISSING_QUANTITY');
      expect((await open(id)).list.status).toBe('READY_FOR_REVIEW');
      expect(await t.prisma.productListVersion.count()).toBe(0);
    });

    it('un ítem eliminado deja de bloquear', async () => {
      const id = await listFromText(owner, t, 'a - 1\nb sin cantidad');
      const { items } = await open(id);
      await owner
        .req('delete', `/lists/${id}/items/${items[1]!.id}`)
        .expect(200);
      await owner.req('post', `/lists/${id}/confirm`).expect(201);
    });

    it('un aviso de parte ilegible impide confirmar hasta que el titular lo resuelve', async () => {
      const reader: PdfReader = {
        open: () =>
          Promise.resolve({
            pageCount: 2,
            readTextLines: (n: number) =>
              n === 2
                ? Promise.reject(new Error('x'))
                : Promise.resolve(['Guantes - 2']),
            renderPng: () => Promise.reject(new Error('x')),
            close: () => Promise.resolve(),
          }),
      };
      const res = await upload(owner, t, {
        name: 'doc.pdf',
        bytes: Buffer.from('%PDF-1.4\nx'),
      }).expect(201);
      const id = res.body.list.id as string;
      await runWorker(
        t,
        processor(t, { extractor: { ocr: new FakeOcr(), pdf: reader } }),
      );
      const blocked = await owner.req('post', `/lists/${id}/confirm`);
      expect(blocked.status).toBe(409);
      expect(blocked.body.warnings).toEqual([
        expect.objectContaining({ code: 'UNREADABLE_PAGE', page: 2 }),
      ]);
      const [warning] = (await open(id)).warnings;
      await owner
        .req('post', `/lists/${id}/warnings/${warning!.id}/resolve`, {})
        .expect(200);
      await owner.req('post', `/lists/${id}/confirm`).expect(201);
    });

    it('ítems activos sin descripción también bloquean', async () => {
      const { buildXlsx } = await import('@dentsupply/ingestion/testing');
      const bytes = Buffer.from(
        buildXlsx([
          {
            name: 'H',
            rows: [
              ['Producto', 'Cantidad'],
              [null, 4],
            ],
          },
        ]),
      );
      const res = await upload(owner, t, { name: 'p.xlsx', bytes }).expect(201);
      await runWorker(t);
      const blocked = await owner.req(
        'post',
        `/lists/${res.body.list.id}/confirm`,
      );
      expect(blocked.status).toBe(409);
      expect(blocked.body.items[0].problems).toContain('MISSING_DESCRIPTION');
    });
  });

  describe('Lista vacía', () => {
    it('se rechaza indicando que la lista no tiene ítems', async () => {
      const bad = await upload(owner, t, {
        name: 'doc.pdf',
        bytes: Buffer.from('%PDF-1.4\nx'),
      }).expect(201);
      await runWorker(t);
      await owner.req('post', `/lists/${bad.body.list.id}/manual`).expect(200);
      const res = await owner.req('post', `/lists/${bad.body.list.id}/confirm`);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('LIST_EMPTY');
      expect(res.body.message).toContain('no tiene ítems');
    });
  });

  describe('Doble confirmación', () => {
    it('dos confirmaciones simultáneas dejan una sola versión', async () => {
      const id = await listFromText(owner, t, 'Resina Ejemplo Flow A2 - 2');
      const [a, b] = await Promise.all([
        owner.req('post', `/lists/${id}/confirm`),
        owner.req('post', `/lists/${id}/confirm`),
      ]);
      expect([a.status, b.status].sort((x, y) => x - y)).toEqual([201, 409]);
      expect(
        await t.prisma.productListVersion.count({ where: { listId: id } }),
      ).toBe(1);
    });
  });

  describe('HU-022 Historial', () => {
    it('«Mis listas»: nombre, estado, ítems y versiones, por última modificación', async () => {
      const first = await listFromText(owner, t, 'a - 1\nb - 2', 'Primera');
      await new Promise((r) => setTimeout(r, 15));
      const second = await listFromText(owner, t, 'c - 1', 'Segunda');
      await new Promise((r) => setTimeout(r, 15));
      await owner.req('post', `/lists/${first}/confirm`).expect(201);
      const res = await owner.req('get', '/lists').expect(200);
      expect(res.body.lists.map((l: { name: string }) => l.name)).toEqual([
        'Primera',
        'Segunda',
      ]);
      expect(res.body.lists[0]).toMatchObject({
        status: 'CONFIRMED',
        itemCount: 2,
        versionCount: 1,
      });
      expect(res.body.lists[1]).toMatchObject({
        id: second,
        status: 'READY_FOR_REVIEW',
        itemCount: 1,
        versionCount: 0,
      });
    });

    it('retomar un borrador: está exactamente como se dejó, aunque pasen días', async () => {
      const id = await listFromText(owner, t, 'guantes nitrilo');
      const { items } = await open(id);
      await owner
        .req('patch', `/lists/${id}/items/${items[0]!.id}`, {
          version: 1,
          quantity: 6,
        })
        .expect(200);
      const before = await open(id);
      t.clock.advance(40 * 24 * 60 * 60 * 1000);
      await runWorker(t);
      expect(await open(id)).toEqual(before);
    });

    it('nueva versión: un borrador con los ítems de la última versión; la anterior sigue intacta con sus resultados', async () => {
      const id = await listFromText(owner, t, 'Resina Ejemplo Flow A2 - 2');
      await owner.req('post', `/lists/${id}/confirm`).expect(201);
      await runSearches(t);
      const v1 = await owner.req('get', `/lists/${id}/versions/1`).expect(200);
      expect(v1.body.version.searchStatus).toBe('DONE');
      const draft = await owner
        .req('post', `/lists/${id}/versions`, {})
        .expect(201);
      expect(draft.body).toMatchObject({
        created: true,
        list: { status: 'READY_FOR_REVIEW' },
      });
      expect(draft.body.items).toHaveLength(1);
      expect(draft.body.items[0]).toMatchObject({
        description: 'Resina Ejemplo Flow A2',
        quantity: '2',
      });
      expect(draft.body.items[0].version).toBe(1);

      await owner
        .req('patch', `/lists/${id}/items/${draft.body.items[0].id}`, {
          version: 1,
          quantity: 9,
        })
        .expect(200);
      const v2 = await owner.req('post', `/lists/${id}/confirm`).expect(201);
      expect(v2.body.version.number).toBe(2);
      expect(v2.body.version.items[0].quantity).toBe('9');

      const old = await owner.req('get', `/lists/${id}/versions/1`).expect(200);
      expect(old.body.version.items[0].quantity).toBe('2');
      expect(old.body.version.items[0].search).toEqual(
        v1.body.version.items[0].search,
      );
      expect(old.body.version.confirmedAt).toBe(v1.body.version.confirmedAt);
      const all = await owner.req('get', `/lists/${id}/versions`).expect(200);
      expect(
        all.body.versions.map((v: { number: number }) => v.number),
      ).toEqual([2, 1]);
    });

    it('un solo borrador a la vez: pedir otra versión lleva al borrador existente', async () => {
      const id = await listFromText(owner, t, 'Resina Ejemplo Flow A2 - 2');
      await owner.req('post', `/lists/${id}/confirm`).expect(201);
      await owner.req('post', `/lists/${id}/versions`, {}).expect(201);
      const { items } = await open(id);
      await owner
        .req('patch', `/lists/${id}/items/${items[0]!.id}`, {
          version: 1,
          quantity: 4,
        })
        .expect(200);
      const again = await owner
        .req('post', `/lists/${id}/versions`, {})
        .expect(200);
      expect(again.body.created).toBe(false);
      expect(again.body.items[0].quantity).toBe('4');
      expect(
        await t.prisma.productListItem.count({ where: { listId: id } }),
      ).toBe(1);
    });

    it('eliminar una lista borra todas sus versiones y su archivo; no hay forma de borrar versiones sueltas', async () => {
      const id = await listFromText(owner, t, 'Resina Ejemplo Flow A2 - 2');
      await owner.req('post', `/lists/${id}/confirm`).expect(201);
      await owner.req('post', `/lists/${id}/versions`, {}).expect(201);
      await owner.req('post', `/lists/${id}/confirm`).expect(201);
      expect(
        (await owner.req('delete', `/lists/${id}/versions/1`)).status,
      ).toBe(404);
      expect(await t.prisma.productListVersion.count()).toBe(2);
      await owner.req('delete', `/lists/${id}`).expect(204);
      expect(await t.prisma.productListVersion.count()).toBe(0);
      expect(await t.prisma.productListVersionItem.count()).toBe(0);
      expect(t.storage.objects.size).toBe(0);
    });

    it('aislamiento por titular: nadie más, ni el ADMIN de la clínica, la lista ni abre sus versiones', async () => {
      const id = await listFromText(
        owner,
        t,
        'Resina Ejemplo Flow A2 - 2',
        'Secreta de Dueña',
      );
      await owner.req('post', `/lists/${id}/confirm`).expect(201);
      const listing = await admin.req('get', '/lists').expect(200);
      expect(JSON.stringify(listing.body)).not.toContain('Secreta');
      expect(listing.body.lists).toEqual([]);
      for (const path of [
        `/lists/${id}/versions`,
        `/lists/${id}/versions/1`,
        `/lists/${id}`,
      ]) {
        expect((await admin.req('get', path)).status).toBe(404);
      }
      expect(
        (await admin.req('post', `/lists/${id}/versions`, {})).status,
      ).toBe(404);
      expect((await admin.req('post', `/lists/${id}/confirm`)).status).toBe(
        404,
      );
    });
  });
});
