import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import { signedInUser, type Actor } from '../support/clinics.js';
import { createPublicSource } from '../support/public-indexing.js';
import {
  createPrivateSource,
  createSupplier,
  platformAdmin,
  supplierUser,
} from '../support/suppliers.js';

const HOST = 'tienda.publica.test';
const url = (path: string) => `https://${HOST}${path}`;

describe('HU-033 Lista de URLs del staff de una fuente pública', () => {
  let t: TestApp;
  let admin: Actor;
  let sourceId: string;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDatabase(t.prisma);
    admin = await platformAdmin(t);
    ({ sourceId } = await createPublicSource(t, {
      status: 'PENDING_VERIFICATION',
    }));
  });

  const put = (body: unknown, id = sourceId) =>
    admin.req('put', `/platform/sources/${id}/urls`, body);
  const get = (id = sourceId) =>
    admin.req('get', `/platform/sources/${id}/urls`);

  it('registra la lista, la devuelve en su orden, sin duplicados ni fragmentos, y la audita', async () => {
    const res = await put({
      urls: [
        url('/p/2'),
        ` ${url('/p/1#reseñas')} `,
        url('/p/2'),
        url('/c?a=1&b=2'),
      ],
    }).expect(200);
    expect(res.body.urls).toEqual([
      url('/p/2'),
      url('/p/1'),
      url('/c?a=1&b=2'),
    ]);
    expect((await get().expect(200)).body.urls).toEqual(res.body.urls);
    const [event] = await t.prisma.auditEvent.findMany({
      where: { action: 'source.url_list_replaced' },
    });
    expect(event).toMatchObject({
      actorUserId: admin.userId,
      targetId: sourceId,
    });
    expect(event?.metadata).toMatchObject({ count: 3, previousCount: 0 });
    // The detail the staff sees reports how many there are.
    const detail = await admin
      .req('get', `/platform/sources/${sourceId}`)
      .expect(200);
    expect(detail.body.source.urlListCount).toBe(3);
  });

  it('reemplazar la lista descarta la anterior; una lista vacía la elimina', async () => {
    await put({ urls: [url('/a'), url('/b')] }).expect(200);
    await put({ urls: [url('/c')] }).expect(200);
    expect((await get()).body.urls).toEqual([url('/c')]);
    await put({ urls: [] }).expect(200);
    expect((await get()).body.urls).toEqual([]);
    expect(await t.prisma.sourcePublicUrl.count()).toBe(0);
    const events = await t.prisma.auditEvent.findMany({
      where: { action: 'source.url_list_replaced' },
      orderBy: { createdAt: 'asc' },
    });
    expect(events.map((e) => (e.metadata as { count: number }).count)).toEqual([
      2, 1, 0,
    ]);
  });

  it.each([
    ['http', 'http://tienda.publica.test/p'],
    ['otro dominio', 'https://otro.test/p'],
    ['subdominio', 'https://www.tienda.publica.test/p'],
    ['puerto', 'https://tienda.publica.test:8443/p'],
    ['credenciales', 'https://u:p@tienda.publica.test/p'],
    ['IP privada', 'https://10.0.0.5/p'],
    ['metadatos', 'https://169.254.169.254/latest'],
    ['esquema ajeno', 'ftp://tienda.publica.test/p'],
    ['texto', 'producto uno'],
  ])(
    'rechaza toda la lista si una URL es inválida (%s) y no cambia la anterior',
    async (_n, bad) => {
      await put({ urls: [url('/previa')] }).expect(200);
      const res = await put({ urls: [url('/ok'), bad] }).expect(400);
      expect(res.body.code).toBe('INVALID_URL');
      expect((await get()).body.urls).toEqual([url('/previa')]);
    },
  );

  it('valida el cuerpo: lista obligatoria, de textos, y con un máximo de 5.000 URLs', async () => {
    await put({}).expect(400);
    await put({ urls: 'https://x' }).expect(400);
    await put({ urls: [1, 2] }).expect(400);
    await put({ urls: [''] }).expect(400);
    const tooMany = Array.from({ length: 5001 }, (_, i) => url(`/p/${i}`));
    await put({ urls: tooMany }).expect(400);
    expect(await t.prisma.sourcePublicUrl.count()).toBe(0);
  });

  it('acepta exactamente 5.000 URLs (cuerpo de cientos de KB)', async () => {
    const urls = Array.from({ length: 5000 }, (_, i) =>
      url(`/catalogo/producto-numero-${i}?ref=staff`),
    );
    const res = await put({ urls }).expect(200);
    expect(res.body.urls).toHaveLength(5000);
    expect((await get()).body.urls[4999]).toBe(urls[4999]);
  });

  it('solo las fuentes públicas tienen lista; una fuente inexistente responde 404', async () => {
    const owner = await supplierUser(t, 'Dueña de Alfa');
    const { supplierId } = await createSupplier(t, owner);
    const { sourceId: privateId } = await createPrivateSource(t, supplierId);
    const res = await put({ urls: [url('/p')] }, privateId).expect(409);
    expect(res.body.code).toBe('NOT_PUBLIC_SOURCE');
    await get(privateId).expect(409);
    await put({ urls: [] }, '00000000-0000-4000-8000-000000000000').expect(404);
  });

  it('solo un PLATFORM_ADMIN puede verla o cambiarla (los demás reciben 404) y sin sesión 401', async () => {
    const pro = await signedInUser(t, { name: 'Profesional' });
    await pro.req('get', `/platform/sources/${sourceId}/urls`).expect(404);
    await pro
      .req('put', `/platform/sources/${sourceId}/urls`, { urls: [] })
      .expect(404);
    await t.http().get(`/platform/sources/${sourceId}/urls`).expect(401);
  });
});
