import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import { feedItem } from '../support/catalog.js';
import { DAY_MS } from '../support/clock.js';
import {
  dashboardWorld,
  ingestion,
  ReportingFeed,
  type DashboardWorld,
} from './support.js';

let t: TestApp;
let w: DashboardWorld;
beforeAll(async () => {
  t = await createTestApp();
});
afterAll(async () => {
  await t.close();
});
beforeEach(async () => {
  await resetDatabase(t.prisma);
  t.mailer.clear();
  t.clock.reset();
  w = await dashboardWorld(t);
});

const base = () => `/suppliers/${w.supplierId}`;

async function ingest(
  items: ReturnType<typeof feedItem>[],
  report?: ConstructorParameters<typeof ReportingFeed>[1],
) {
  return ingestion(t).runSync(w.sourceId, new ReportingFeed(items, report));
}

describe('HU-051 Panel del proveedor: resumen', () => {
  it('cuenta publicaciones vigentes, no vigentes y en revisión, y las fuentes con la última sincronización fallida', async () => {
    await ingest([
      feedItem({ id: 'p-1', title: 'Resina Ejemplo Flow A2 jeringa 4 g' }),
      feedItem({ id: 'p-2', title: 'Resina Ejemplo Flow A3 jeringa 4 g' }),
      feedItem({ id: 'p-3', title: 'Producto sin dato de empaque' }),
    ]);
    // One publication goes missing at the source.
    await ingest([
      feedItem({ id: 'p-1', title: 'Resina Ejemplo Flow A2 jeringa 4 g' }),
      feedItem({ id: 'p-2', title: 'Resina Ejemplo Flow A3 jeringa 4 g' }),
    ]);
    const res = await w.owner.req('get', `${base()}/overview`).expect(200);
    const total =
      res.body.summary.current +
      res.body.summary.notCurrent +
      res.body.summary.inReview;
    expect(total).toBe(3);
    expect(res.body.summary.notCurrent).toBe(1);
    expect(res.body.summary.failedSources).toEqual([]);
    expect(res.body.links).toEqual({
      catalog: `${base()}/catalog`,
      analytics: `${base()}/analytics`,
    });

    await t.prisma.syncRun.create({
      data: {
        sourceId: w.sourceId,
        status: 'FAILED',
        complete: false,
        startedAt: new Date(t.clock.now().getTime() + 1000),
        finishedAt: new Date(t.clock.now().getTime() + 2000),
      },
    });
    const failed = await w.owner.req('get', `${base()}/overview`).expect(200);
    expect(failed.body.summary.failedSources).toEqual([
      { id: w.sourceId, name: 'Tienda Alfa' },
    ]);
  });

  it('todos los roles lo ven y nunca contiene datos de profesionales', async () => {
    for (const actor of [w.owner, w.manager, w.viewer]) {
      const res = await actor.req('get', `${base()}/overview`).expect(200);
      expect(res.body.summary).toBeDefined();
      expect(JSON.stringify(res.body)).not.toMatch(
        /history|searchQuery|comparison|rfq|draft/i,
      );
    }
  });

  it('sin suscripción vigente solo se ve el estado de la suscripción', async () => {
    t.clock.advance(400 * DAY_MS);
    await w.owner.req('get', `${base()}/overview`).expect(403);
    await w.owner.req('get', `${base()}/catalog`).expect(403);
    const sub = await w.owner.req('get', `${base()}/subscription`).expect(200);
    expect(sub.body.subscription.state).toBe('EXPIRED');
  });

  it('el resumen de otro proveedor es un 404', async () => {
    await w.other.req('get', `${base()}/overview`).expect(404);
  });
});

describe('HU-052 Roles: huecos', () => {
  it('no existe ninguna ruta de proveedor para crear, modificar ni renovar períodos', async () => {
    for (const method of ['post', 'put', 'patch', 'delete'] as const) {
      for (const path of [
        `${base()}/subscription-periods`,
        `${base()}/subscription/renew`,
        `${base()}/subscription`,
      ]) {
        const res = await w.owner.req(method, path, {});
        expect([404, 405], `${method} ${path}`).toContain(res.status);
      }
    }
    expect(
      await t.prisma.subscriptionPeriod.count({
        where: { supplierId: w.supplierId },
      }),
    ).toBe(1);
  });

  it('un permiso faltante dentro del propio proveedor es 403 y en otro proveedor es 404', async () => {
    const audit = await w.viewer.req('get', `${base()}/audit`).expect(403);
    expect(audit.body.code).toBe('SUPPLIER_PERMISSION_DENIED');
    await w.manager.req('get', `${base()}/audit`).expect(403);
    await w.viewer
      .req('post', `${base()}/integrations/${w.sourceId}/sync`)
      .expect(403);
    await w.other.req('get', `${base()}/audit`).expect(404);
    await w.other.req('get', `${base()}/catalog`).expect(404);
  });

  it('un cambio de rol aplica desde la siguiente petición', async () => {
    const membership = await t.prisma.supplierMembership.findFirstOrThrow({
      where: { supplierId: w.supplierId, userId: w.viewer.userId },
    });
    const sync = () =>
      w.viewer.req('post', `${base()}/integrations/${w.sourceId}/sync`);
    await sync().expect(403);
    await w.owner
      .req('patch', `${base()}/members/${membership.id}`, { role: 'MANAGER' })
      .expect(200);
    await sync().expect(202);
    await w.owner
      .req('patch', `${base()}/members/${membership.id}`, { role: 'VIEWER' })
      .expect(200);
    await sync().expect(403);
    await w.owner
      .req('delete', `${base()}/members/${membership.id}`)
      .expect(204);
    await w.viewer.req('get', `${base()}/catalog`).expect(404);
  });
});

describe('HU-053 Catálogo propio', () => {
  it('lista las publicaciones con los campos del contrato, de solo lectura', async () => {
    await ingest([
      feedItem({
        id: 'p-1',
        title: 'Resina Ejemplo Flow A2 jeringa 4 g',
        sku: 'RES-A2',
        price: '10000',
        priceIncludesTax: true,
        stockQuantity: '12',
        stockAvailability: 'IN_STOCK',
        inventoryTracked: true,
      }),
      feedItem({
        id: 'p-2',
        title: 'Guante sin precio',
        price: null,
        stock: null,
      }),
    ]);
    const res = await w.viewer.req('get', `${base()}/catalog`).expect(200);
    expect(res.body.pageSize).toBe(50);
    expect(res.body.total).toBe(2);
    const priced = res.body.items.find((i: { title: string }) =>
      i.title.startsWith('Resina'),
    );
    expect(priced).toMatchObject({
      code: 'RES-A2',
      price: '10000',
      currency: 'CLP',
      taxStatus: 'INCLUDED',
      source: { id: w.sourceId, name: 'Tienda Alfa' },
    });
    expect(priced.stock.quantity).toBe('12');
    expect(priced.lastVerifiedAt).not.toBeNull();
    const unpriced = res.body.items.find((i: { title: string }) =>
      i.title.startsWith('Guante'),
    );
    expect(unpriced.price).toBeNull();
    expect(unpriced.notes.price).toBe('Precio por consultar');
    // Read only.
    for (const method of ['post', 'put', 'patch', 'delete'] as const) {
      const r = await w.owner.req(method, `${base()}/catalog`, {});
      expect([404, 405]).toContain(r.status);
    }
  });

  it('filtra por estado, fuente y título o código, y pagina de a 50', async () => {
    const items = Array.from({ length: 55 }, (_, i) =>
      feedItem({
        id: `p-${i}`,
        title: `Insumo ${String(i).padStart(2, '0')}`,
        sku: `SKU-${i}`,
      }),
    );
    await ingest(items);
    const first = await w.owner.req('get', `${base()}/catalog`).expect(200);
    expect(first.body.items).toHaveLength(50);
    expect(first.body.total).toBe(55);
    const second = await w.owner
      .req('get', `${base()}/catalog?page=2`)
      .expect(200);
    expect(second.body.items).toHaveLength(5);
    const byCode = await w.owner
      .req('get', `${base()}/catalog?q=sku-7`)
      .expect(200);
    expect(byCode.body.total).toBe(1);
    const otherSource = await w.owner
      .req('get', `${base()}/catalog?sourceId=${w.otherSupplierId}`)
      .expect(200);
    expect(otherSource.body.total).toBe(0);
    await ingest(items.slice(0, 50));
    const gone = await w.owner
      .req('get', `${base()}/catalog?state=NOT_CURRENT`)
      .expect(200);
    expect(gone.body.total).toBe(5);
    expect(
      gone.body.items.every(
        (i: { state: string }) => i.state === 'NOT_CURRENT',
      ),
    ).toBe(true);
  });

  it('no mezcla publicaciones de otro proveedor', async () => {
    await ingest([feedItem({ id: 'p-1', title: 'Solo de Alfa' })]);
    const res = await w.other
      .req('get', `/suppliers/${w.otherSupplierId}/catalog`)
      .expect(200);
    expect(res.body.total).toBe(0);
    await w.other
      .req('get', `${base()}/sources/${w.sourceId}/sync-errors`)
      .expect(404);
  });

  it('muestra los errores de la última sincronización: estado, fechas, duración, códigos y los ítems', async () => {
    await ingest([feedItem({ id: 'p-1', title: 'Resina A2' })], {
      itemErrors: [
        { code: 'MAPPING_FAILED', ref: 'p-9' },
        { code: 'MAPPING_FAILED', ref: 'p-10' },
        { code: 'PRICE_INVALID', ref: 'p-11' },
      ],
      unreadablePages: 0,
    });
    const res = await w.viewer
      .req('get', `${base()}/sources/${w.sourceId}/sync-errors`)
      .expect(200);
    expect(res.body.lastSync.status).toBeDefined();
    expect(res.body.lastSync.startedAt).toBeDefined();
    expect(res.body.lastSync.durationMs).not.toBeUndefined();
    expect(res.body.lastSync.errorCodes).toEqual({
      MAPPING_FAILED: 2,
      PRICE_INVALID: 1,
    });
    expect(res.body.lastSync.errorCount).toBe(3);
    expect(res.body.items).toEqual(
      expect.arrayContaining([
        { ref: 'p-9', code: 'MAPPING_FAILED' },
        { ref: 'p-11', code: 'PRICE_INVALID' },
      ]),
    );
  });
});
