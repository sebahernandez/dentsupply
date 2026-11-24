import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createHarness,
  createSource,
  fileItem,
  resetDatabase,
  type Harness,
} from './support/harness.js';

const h: Harness = createHarness();
let sourceId: string;

beforeEach(async () => {
  await resetDatabase(h.prisma);
  h.clock.set('2026-11-23T12:00:00.000Z');
  ({ sourceId } = await createSource(h.prisma, {
    isPrivateIntegration: true,
    kind: 'SHOPIFY',
  }));
});
afterAll(() => h.close());

const offer = () =>
  h.prisma.offer.findFirstOrThrow({
    include: { history: { orderBy: { validTo: 'asc' } } },
  });
const publicationId = async () =>
  (await h.prisma.publication.findFirstOrThrow({})).id;

describe('HU-034 Verificar sin cambiar', () => {
  it('una sincronización exitosa que vuelve a ver la publicación actualiza la verificación sin crear historial', async () => {
    await h.sync(sourceId, [fileItem({ id: 'a', price: '12990' })]);
    const first = await offer();
    h.clock.advanceMinutes(10 * 60);
    await h.sync(sourceId, [fileItem({ id: 'a', price: '12990' })]);
    const second = await offer();
    expect(second.verifiedAt).toEqual(new Date('2026-11-23T22:00:00.000Z'));
    expect(second.verifiedAt.getTime()).toBeGreaterThan(
      first.verifiedAt.getTime(),
    );
    // The values did not change: same validity start, no history entry.
    expect(second.validFrom).toEqual(first.validFrom);
    expect(second.history).toHaveLength(0);
  });

  it('una corrida parcial verifica los ítems que sí vio', async () => {
    await h.sync(sourceId, [
      fileItem({ id: 'a' }),
      fileItem({ id: 'b', title: 'Otra resina Flow A2 jeringa 4 g' }),
    ]);
    h.clock.advanceMinutes(60);
    await h.sync(sourceId, [fileItem({ id: 'a' })], { complete: false });
    const offers = await h.prisma.offer.findMany({
      include: { publication: true },
    });
    const byId = Object.fromEntries(
      offers.map((o) => [o.publication.externalId, o.verifiedAt.toISOString()]),
    );
    expect(byId.a).toBe('2026-11-23T13:00:00.000Z');
    expect(byId.b).toBe('2026-11-23T12:00:00.000Z');
  });
});

describe('HU-034 Historial consultable', () => {
  it('el staff ve cada valor anterior con su moneda, su situación de impuestos y su período de vigencia', async () => {
    await h.sync(sourceId, [
      fileItem({
        id: 'a',
        price: '12990',
        currency: 'CLP',
        priceIncludesTax: true,
      }),
    ]);
    h.clock.advanceMinutes(24 * 60);
    await h.sync(sourceId, [
      fileItem({
        id: 'a',
        price: '13990',
        currency: 'CLP',
        priceIncludesTax: false,
      }),
    ]);
    h.clock.advanceMinutes(24 * 60);
    // Nothing changes: no new entry.
    await h.sync(sourceId, [
      fileItem({
        id: 'a',
        price: '13990',
        currency: 'CLP',
        priceIncludesTax: false,
      }),
    ]);
    h.clock.advanceMinutes(24 * 60);
    await h.sync(sourceId, [
      fileItem({
        id: 'a',
        price: '14.5',
        currency: 'USD',
        priceIncludesTax: false,
      }),
    ]);

    const detail = await h.review.getPublication(await publicationId());
    expect(detail.offer).toMatchObject({ price: '14.5', currency: 'USD' });
    expect(detail.priceHistory).toEqual([
      expect.objectContaining({
        price: '13990',
        currency: 'CLP',
        taxStatus: 'EXCLUDED',
        validFrom: '2026-11-24T12:00:00.000Z',
        validTo: '2026-11-26T12:00:00.000Z',
      }),
      expect.objectContaining({
        price: '12990',
        currency: 'CLP',
        taxStatus: 'INCLUDED',
        validFrom: '2026-11-23T12:00:00.000Z',
        validTo: '2026-11-24T12:00:00.000Z',
      }),
    ]);
  });

  it('el detalle de revisión muestra el stock derivado, la cantidad exacta y si está desactualizado', async () => {
    await h.sync(sourceId, [fileItem({ id: 'a', stock: 7 })]);
    const id = await publicationId();
    const fresh = (await h.review.getPublication(id)).offer;
    expect(fresh).toMatchObject({
      stockQuantity: '7',
      inventoryTracked: true,
      stock: { state: 'CONFIRMED', availability: 'AVAILABLE' },
      stale: false,
    });
    h.clock.advanceMinutes(73 * 60);
    const stale = (await h.review.getPublication(id)).offer;
    expect(stale).toMatchObject({
      stockQuantity: '7',
      stock: { state: 'STALE', availability: null },
      stale: true,
    });
  });

  it('el detalle de una fuente que falló marca la oferta como desactualizada aunque sea reciente', async () => {
    await h.sync(sourceId, [fileItem({ id: 'a' })]);
    h.clock.advanceMinutes(60);
    await h.ingestion.runSync(sourceId, {
      open: () => Promise.reject(new Error('boom')),
    });
    const detail = await h.review.getPublication(await publicationId());
    expect(detail.offer?.stale).toBe(true);
    expect(detail.offer?.stock.state).toBe('STALE');
  });
});

describe('HU-035 Stock', () => {
  it('guarda la cantidad exacta y la disponibilidad declarada por separado', async () => {
    await h.sync(sourceId, [
      fileItem({ id: 'a', stock: 12 }),
      fileItem({ id: 'b', stock: 0, title: 'Otra resina B jeringa 4 g' }),
      fileItem({ id: 'c', stock: -2, title: 'Otra resina C jeringa 4 g' }),
      fileItem({
        id: 'd',
        stock: 'bajo pedido',
        title: 'Otra resina D jeringa 4 g',
      }),
    ]);
    const rows = await h.prisma.offer.findMany({
      include: { publication: true },
    });
    const by = Object.fromEntries(
      rows.map((o) => [
        o.publication.externalId,
        [o.stockState, o.stockQuantity?.toString() ?? null, o.inventoryTracked],
      ]),
    );
    expect(by).toEqual({
      a: ['IN_STOCK', '12', true],
      b: ['OUT_OF_STOCK', '0', true],
      c: ['OUT_OF_STOCK', '-2', true],
      d: ['BACKORDER', null, false],
    });
  });

  it('un cambio de cantidad queda en el historial', async () => {
    await h.sync(sourceId, [fileItem({ id: 'a', stock: 12 })]);
    h.clock.advanceMinutes(60);
    await h.sync(sourceId, [fileItem({ id: 'a', stock: 11 })]);
    expect((await offer()).history).toHaveLength(1);
  });
});
