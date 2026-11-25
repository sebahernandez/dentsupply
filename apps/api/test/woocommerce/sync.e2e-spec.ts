import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  deriveStockPresentation,
  type ExecutionOutcome,
} from '@dentsupply/catalog';
import { WooCommerceCredentialService } from '@dentsupply/integrations';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import type { Actor } from '../support/clinics.js';
import {
  MockWooCommerce,
  PRIVATE_DNS_HOST,
  WOO_HOST,
  egressToWoo,
  type MockWooProduct,
} from '../support/mock-woocommerce.js';
import {
  connectStore,
  createWooSyncRig,
  sampleWooProducts,
  type WooSyncRig,
} from '../support/woocommerce.js';
import {
  addSupplierMember,
  createSupplier,
  platformAdmin,
  supplierUser,
} from '../support/suppliers.js';

const HOUR_MS = 3_600_000;

let t: TestApp;
let mock: MockWooCommerce;
let egress: ReturnType<typeof egressToWoo>;
let rig: WooSyncRig;

beforeAll(async () => {
  mock = new MockWooCommerce();
  await mock.start();
  egress = egressToWoo(mock);
  t = await createTestApp({}, { shopifyEgress: egress });
  rig = createWooSyncRig(t, egress);
});
afterAll(async () => {
  await t.close();
  await mock.stop();
});
beforeEach(async () => {
  await resetDatabase(t.prisma);
  t.mailer.clear();
  t.clock.reset();
  mock.stores.clear();
  mock.requests.length = 0;
  egress.calls.length = 0;
});

interface Connected {
  supplierId: string;
  sourceId: string;
  owner: Actor;
  manager: Actor;
  viewer: Actor;
  admin: Actor;
  consumerKey: string;
}

async function connected(
  products?: MockWooProduct[],
  storeOptions: Parameters<MockWooCommerce['addStore']>[1] = {},
): Promise<Connected> {
  const owner = await supplierUser(t, 'Dueña de Alfa');
  const manager = await supplierUser(t, 'Gestora de Alfa');
  const viewer = await supplierUser(t, 'Lector de Alfa');
  const admin = await platformAdmin(t);
  const { supplierId } = await createSupplier(t, owner);
  await addSupplierMember(t, supplierId, manager, 'MANAGER');
  await addSupplierMember(t, supplierId, viewer, 'VIEWER');
  mock.addStore(WOO_HOST, {
    products: products ?? sampleWooProducts(new Date(Date.now() - 5 * HOUR_MS)),
    ...storeOptions,
  });
  const { sourceId, consumerKey } = await connectStore(
    t,
    owner,
    mock,
    supplierId,
  );
  mock.requests.length = 0;
  egress.calls.length = 0;
  return { supplierId, sourceId, owner, manager, viewer, admin, consumerKey };
}

const simple = (
  id: number,
  price = '1000',
  modified?: Date,
): MockWooProduct => ({
  id,
  name: `Producto ${id}`,
  sku: `SKU-${id}`,
  price,
  manage_stock: true,
  stock_quantity: id,
  stock_status: 'instock',
  ...(modified ? { modified } : {}),
});

function summaryOf(outcome: ExecutionOutcome) {
  if (outcome.status !== 'COMPLETED' && outcome.status !== 'PARTIAL') {
    throw new Error(`expected a finished run, got ${outcome.status}`);
  }
  return outcome.summary;
}

function failureOf(outcome: ExecutionOutcome) {
  if (outcome.status !== 'RETRY' && outcome.status !== 'FAILED') {
    throw new Error(`expected a failure, got ${outcome.status}`);
  }
  return outcome.failure;
}

const productRequests = () => mock.rest(/\/wc\/v3\/products$/);
const publications = (sourceId: string) =>
  t.prisma.publication.findMany({
    where: { sourceId },
    include: { offer: true },
    orderBy: { externalId: 'asc' },
  });

describe('HU-032 WooCommerce: sincronización completa', () => {
  it('Sincronización completa: mapea productos y variaciones con precio en CLP y stock', async () => {
    const c = await connected();
    const outcome = await rig.run(c.sourceId);
    const summary = summaryOf(outcome);
    expect(outcome.status).toBe('COMPLETED');
    expect(summary).toMatchObject({ complete: true });
    expect(summary.counts).toMatchObject({
      itemsSeen: 4,
      created: 4,
      invalid: 0,
    });

    const rows = await publications(c.sourceId);
    expect(
      rows.map((r) => [r.externalId, r.status, r.sku, r.gtin, r.title]),
    ).toEqual([
      ['11', 'ACTIVE', 'RES-A2', '7801234567890', 'Resina Compuesta Flow'],
      ['12', 'ACTIVE', 'ACI-37', null, 'Ácido grabador 37% jeringa'],
      ['131', 'ACTIVE', 'COMP-A2', null, 'Composite Universal - A2'],
      ['132', 'ACTIVE', 'COMP-A3', null, 'Composite Universal - A3'],
    ]);
    // CLP no tiene decimales: «12990.00» queda 12990 y no «Precio por consultar».
    expect(
      rows.map((r) => [r.offer?.price?.toString(), r.offer?.currency]),
    ).toEqual([
      ['12990', 'CLP'],
      ['4990', 'CLP'],
      ['24990', 'CLP'],
      ['24990', 'CLP'],
    ]);
    expect(rows.some((r) => r.needsReview.includes('AMBIGUOUS_PRICE'))).toBe(
      false,
    );

    const stock = (offer: (typeof rows)[number]['offer']) =>
      deriveStockPresentation({
        stockState: offer!.stockState,
        stockQuantity: offer!.stockQuantity?.toString() ?? null,
        inventoryTracked: offer!.inventoryTracked,
        isPrivateIntegration: true,
        verifiedAt: offer!.verifiedAt,
        latestRun: { status: 'COMPLETED', startedAt: new Date() },
        now: new Date(),
      });
    const [tracked, reportedIn, variationTracked, reportedOut] = rows.map(
      (r) => r.offer,
    );
    // manage_stock con cantidad: stock CONFIRMED y cantidad exacta guardada.
    expect(tracked?.stockQuantity?.toString()).toBe('10');
    expect(stock(tracked)).toEqual({
      state: 'CONFIRMED',
      availability: 'AVAILABLE',
    });
    expect(stock(variationTracked)).toEqual({
      state: 'CONFIRMED',
      availability: 'AVAILABLE',
    });
    // Sin manage_stock: solo stock_status, REPORTED y sin cantidad.
    expect(reportedIn?.stockQuantity).toBeNull();
    expect(reportedIn?.inventoryTracked).toBe(false);
    expect(stock(reportedIn)).toEqual({
      state: 'REPORTED',
      availability: 'AVAILABLE',
    });
    expect(stock(reportedOut)).toEqual({
      state: 'REPORTED',
      availability: 'OUT_OF_STOCK',
    });
  });

  it('Sincronización completa: guarda el original antes de mapear con su procedencia', async () => {
    const c = await connected();
    await rig.run(c.sourceId);
    const row = await t.prisma.publication.findFirstOrThrow({
      where: { sourceId: c.sourceId, externalId: '131' },
    });
    const version = await t.prisma.publicationVersion.findFirstOrThrow({
      where: { publicationId: row.id },
    });
    expect(version).toMatchObject({
      sourceKind: 'WOOCOMMERCE',
      endpoint: `https://${WOO_HOST}/wp-json/wc/v3/products/13/variations`,
      apiVersion: 'wc/v3',
      mapperVersion: 'woocommerce@1',
    });
    expect(version.fetchedAt).not.toBeNull();
    // El JSON de la API tal como llegó (producto padre y variación), con la moneda.
    expect(version.raw).toMatchObject({
      store: { currency: 'CLP', origin: `https://${WOO_HOST}` },
      product: { id: 13, type: 'variable' },
      variation: { id: 131, price: '24990', sku: 'COMP-A2' },
    });
    // Ningún dato de clientes o pedidos: solo productos, variaciones y ajustes.
    const paths = new Set(mock.requests.map((r) => r.path));
    expect([...paths].sort()).toEqual([
      '/wp-json/wc/v3/products',
      '/wp-json/wc/v3/products/13/variations',
      '/wp-json/wc/v3/settings/general/woocommerce_currency',
    ]);
  });

  it('Sincronización completa: pide la moneda una vez, autentica con Basic y pagina de a 100', async () => {
    const many = Array.from({ length: 205 }, (_, i) => simple(i + 1));
    const c = await connected(many);
    const outcome = await rig.run(c.sourceId);
    expect(summaryOf(outcome).counts.created).toBe(205);
    expect(mock.rest(/woocommerce_currency$/)).toHaveLength(1);
    const pages = productRequests();
    expect(pages.map((r) => r.query.page)).toEqual(['1', '2', '3']);
    for (const request of pages) {
      expect(request.query).toMatchObject({
        per_page: '100',
        status: 'publish',
      });
      expect(request.authorization?.startsWith('Basic ')).toBe(true);
      expect(request.basic?.key).toBe(c.consumerKey);
      expect(Object.keys(request.query)).not.toContain('consumer_key');
      // Un FULL no filtra por fecha.
      expect(request.query.modified_after).toBeUndefined();
    }
  });

  it('Sincronización completa: la moneda sale del estado del sistema si no hay ajuste', async () => {
    const c = await connected(undefined, { noSettingsRoute: true });
    const outcome = await rig.run(c.sourceId);
    expect(outcome.status).toBe('COMPLETED');
    expect(mock.rest(/system_status$/)).toHaveLength(1);
    const [first] = await publications(c.sourceId);
    expect(first?.offer?.currency).toBe('CLP');
  });

  it('Sincronización completa: un precio con decimales reales en CLP es ambiguo y va a revisión', async () => {
    const c = await connected([
      simple(1, '4990.50'),
      simple(2, '19.990'),
      simple(3, '1.000'),
    ]);
    await rig.run(c.sourceId);
    const [a, b, d] = await publications(c.sourceId);
    // Nunca se redondea: un dígito distinto de cero sobre los decimales de CLP.
    expect(a?.offer?.price).toBeNull();
    expect(a?.needsReview).toContain('AMBIGUOUS_PRICE');
    // En un decimal de máquina el punto siempre es decimal: «19.990» = 19.99
    // no cabe en CLP (dígito distinto de cero), «1.000» = 1.
    expect(b?.offer?.price).toBeNull();
    expect(b?.needsReview).toContain('AMBIGUOUS_PRICE');
    expect(d?.offer?.price?.toString()).toBe('1');
  });

  it('Sincronización completa: una página que falla deja la corrida FAILED sin marcar nada como desaparecido', async () => {
    const many = Array.from({ length: 150 }, (_, i) => simple(i + 1));
    const c = await connected(many);
    await rig.run(c.sourceId);
    // En la segunda página la tienda responde 503: la corrida no está completa.
    mock.store(WOO_HOST).products = many.slice(0, 120);
    const store = mock.store(WOO_HOST);
    const original = store.forceStatus;
    store.forceStatus = 503;
    const outcome = await rig.run(c.sourceId);
    store.forceStatus = original;
    expect(outcome.status).toBe('RETRY');
    const rows = await publications(c.sourceId);
    expect(rows.filter((r) => r.status === 'MISSING_AT_SOURCE')).toHaveLength(
      0,
    );
  });
});

describe('HU-032 WooCommerce: sincronización incremental', () => {
  it('Sincronización incremental: lee solo lo modificado desde la última sincronización exitosa, sin duplicar', async () => {
    const old = new Date(Date.now() - 5 * HOUR_MS);
    const c = await connected([
      simple(1, '1000', old),
      simple(2, '2000', old),
      simple(3, '3000', old),
    ]);
    const first = await rig.run(c.sourceId);
    expect(summaryOf(first).counts.created).toBe(3);
    const firstRun = await t.prisma.syncRun.findFirstOrThrow({
      where: { sourceId: c.sourceId },
    });
    expect(firstRun.scope).toBe('FULL');
    const versionsAfterFull = await t.prisma.publicationVersion.count();
    mock.requests.length = 0;

    // Pasa una hora; la tienda modifica solo el producto 2.
    t.clock.advance(HOUR_MS);
    mock.store(WOO_HOST).products[1] = simple(2, '2500', t.clock.now());
    const outcome = await rig.run(c.sourceId, { scope: 'INCREMENTAL' });
    const summary = summaryOf(outcome);
    expect(outcome.status).toBe('COMPLETED');
    expect(summary.counts).toMatchObject({
      itemsSeen: 1,
      created: 0,
      updated: 1,
      unchanged: 0,
    });
    // Pide modified_after = inicio de la última corrida exitosa (menos el
    // margen de 2 minutos), en GMT.
    const asked = productRequests()[0]!.query;
    expect(asked.dates_are_gmt).toBe('true');
    expect(asked.modified_after).toBe(
      new Date(firstRun.startedAt.getTime() - 2 * 60_000)
        .toISOString()
        .slice(0, 19),
    );
    // Sin duplicar publicaciones: siguen 3, una con precio nuevo y su historial.
    const rows = await publications(c.sourceId);
    expect(rows).toHaveLength(3);
    expect(rows.map((r) => r.offer?.price?.toString())).toEqual([
      '1000',
      '2500',
      '3000',
    ]);
    expect(await t.prisma.offerHistory.count()).toBe(1);
    expect(await t.prisma.publicationVersion.count()).toBe(
      versionsAfterFull + 1,
    );
    const run = await t.prisma.syncRun.findFirstOrThrow({
      where: { sourceId: c.sourceId, scope: 'INCREMENTAL' },
    });
    expect(run).toMatchObject({ status: 'COMPLETED', complete: false });
  });

  it('Sincronización incremental: sin cambios no lee productos y repetirla no duplica nada', async () => {
    const old = new Date(Date.now() - 5 * HOUR_MS);
    const c = await connected([simple(1, '1000', old), simple(2, '2000', old)]);
    await rig.run(c.sourceId);
    t.clock.advance(HOUR_MS);
    for (let i = 0; i < 2; i += 1) {
      const outcome = await rig.run(c.sourceId, { scope: 'INCREMENTAL' });
      expect(summaryOf(outcome).counts).toMatchObject({
        itemsSeen: 0,
        created: 0,
      });
      t.clock.advance(HOUR_MS);
    }
    expect(await publications(c.sourceId)).toHaveLength(2);
    expect(await t.prisma.publicationVersion.count()).toBe(2);
  });

  it('Sincronización incremental: un producto tocado sin cambiar su oferta no crea historial', async () => {
    const old = new Date(Date.now() - 5 * HOUR_MS);
    const c = await connected([simple(1, '1000', old)]);
    await rig.run(c.sourceId);
    t.clock.advance(HOUR_MS);
    // La tienda "toca" el producto (nueva fecha) pero el contenido es el mismo.
    mock.store(WOO_HOST).products[0]!.modified = new Date(
      t.clock.now().getTime() - 1000,
    );
    const outcome = await rig.run(c.sourceId, { scope: 'INCREMENTAL' });
    // El original cambió (nueva fecha de modificación): una versión nueva,
    // pero ningún cambio de precio, stock ni impuestos que registrar.
    expect(summaryOf(outcome).counts).toMatchObject({
      itemsSeen: 1,
      created: 0,
    });
    expect(await t.prisma.offerHistory.count()).toBe(0);
    expect(await publications(c.sourceId)).toHaveLength(1);
  });

  it('Sincronización incremental: la lectura incremental nunca declara desaparecido nada', async () => {
    const old = new Date(Date.now() - 5 * HOUR_MS);
    const c = await connected([simple(1, '1000', old), simple(2, '2000', old)]);
    await rig.run(c.sourceId);
    t.clock.advance(HOUR_MS);
    // El producto 1 ya no está en la tienda, pero una lectura incremental
    // solo ve lo modificado: no puede concluir que desapareció.
    mock.store(WOO_HOST).products.shift();
    const outcome = await rig.run(c.sourceId, { scope: 'INCREMENTAL' });
    expect(summaryOf(outcome).counts.missing).toBe(0);
    const rows = await publications(c.sourceId);
    expect(rows.every((r) => r.status === 'ACTIVE')).toBe(true);
  });

  it('Sincronización incremental: una corrida fallida no mueve la marca de agua', async () => {
    const old = new Date(Date.now() - 5 * HOUR_MS);
    const c = await connected([simple(1, '1000', old)]);
    await rig.run(c.sourceId);
    const fullStart = (
      await t.prisma.syncRun.findFirstOrThrow({
        where: { sourceId: c.sourceId },
      })
    ).startedAt;
    t.clock.advance(HOUR_MS);
    mock.store(WOO_HOST).products[0] = simple(1, '1500', t.clock.now());
    // La tienda falla: la corrida incremental queda FAILED (transitoria).
    mock.store(WOO_HOST).forceStatus = 503;
    const failed = await rig.run(c.sourceId, { scope: 'INCREMENTAL' });
    expect(failed.status).toBe('RETRY');
    mock.store(WOO_HOST).forceStatus = null;
    t.clock.advance(HOUR_MS);
    mock.requests.length = 0;
    const outcome = await rig.run(c.sourceId, { scope: 'INCREMENTAL' });
    // Lee otra vez desde la corrida COMPLETA (no desde la que falló) y no
    // pierde el cambio.
    expect(productRequests()[0]!.query.modified_after).toBe(
      new Date(fullStart.getTime() - 2 * 60_000).toISOString().slice(0, 19),
    );
    expect(summaryOf(outcome).counts.updated).toBe(1);
    const [row] = await publications(c.sourceId);
    expect(row?.offer?.price?.toString()).toBe('1500');
  });

  it('Sincronización incremental: sin corrida previa lee todo (sin filtro de fecha)', async () => {
    const c = await connected([simple(1), simple(2)]);
    const outcome = await rig.run(c.sourceId, { scope: 'INCREMENTAL' });
    expect(summaryOf(outcome).counts.created).toBe(2);
    expect(productRequests()[0]!.query.modified_after).toBeUndefined();
  });

  it('Sincronización incremental: una variación de un producto modificado se relee', async () => {
    const old = new Date(Date.now() - 5 * HOUR_MS);
    const c = await connected(sampleWooProducts(old));
    await rig.run(c.sourceId);
    t.clock.advance(HOUR_MS);
    const variable = mock.store(WOO_HOST).products[2]!;
    variable.modified = t.clock.now();
    variable.variations![0]!.price = '26990';
    const outcome = await rig.run(c.sourceId, { scope: 'INCREMENTAL' });
    expect(summaryOf(outcome).counts).toMatchObject({
      itemsSeen: 2,
      created: 0,
    });
    const rows = await publications(c.sourceId);
    expect(rows).toHaveLength(4);
    expect(rows.map((r) => r.offer?.price?.toString())).toEqual([
      '12990',
      '4990',
      '26990',
      '24990',
    ]);
    expect(await t.prisma.offerHistory.count()).toBe(1);
  });

  it('Sincronización incremental: la hora se pide, el planificador lo encola y una completa pendiente lo reemplaza', async () => {
    const c = await connected();
    // La solicitud de la conexión espera en la cola de salida.
    expect(await t.prisma.syncRequest.count()).toBe(1);
    await rig.syncOutbox.drain(async () => undefined);
    await rig.run(c.sourceId);
    const requested = async () => {
      const rows = await t.prisma.syncRequest.findMany({
        where: { enqueuedAt: null },
      });
      await rig.syncOutbox.drain(async () => undefined);
      return rows.map((r) => r.reason);
    };
    t.clock.advance(30 * 60_000);
    expect(await rig.scheduler.tick()).toEqual([]);
    t.clock.advance(31 * 60_000);
    expect(await rig.scheduler.tick()).toEqual([c.sourceId]);
    expect(await requested()).toEqual(['SCHEDULED_INCREMENTAL']);
    // Cada hora de nuevo, hasta que toca la reconciliación completa de 24 h.
    await rig.run(c.sourceId, { scope: 'INCREMENTAL' });
    t.clock.advance(61 * 60_000);
    expect(await rig.scheduler.tick()).toEqual([c.sourceId]);
    expect(await requested()).toEqual(['SCHEDULED_INCREMENTAL']);
    t.clock.advance(23 * HOUR_MS);
    expect(await rig.scheduler.tick()).toEqual([c.sourceId]);
    expect(await requested()).toEqual(['SCHEDULED_RECONCILIATION']);
    // Una solicitud incremental que espera es reemplazada por una completa.
    await rig.syncOutbox.requestIncrementalSync(c.sourceId);
    await rig.syncOutbox.requestFullSync(
      c.sourceId,
      'SCHEDULED_RECONCILIATION',
    );
    await rig.syncOutbox.requestIncrementalSync(c.sourceId);
    expect(await requested()).toEqual(['SCHEDULED_RECONCILIATION']);
  });
});

describe('HU-032 WooCommerce: reconciliación diaria', () => {
  it('Reconciliación diaria: detecta los productos eliminados como MISSING_AT_SOURCE', async () => {
    const c = await connected();
    await rig.run(c.sourceId);
    // La tienda elimina un producto simple, una variación y despublica otro.
    const store = mock.store(WOO_HOST);
    store.products = store.products.filter((p) => p.id !== 11);
    store.products[1]!.variations!.pop();
    store.products[0]!.status = 'draft';
    t.clock.advance(24 * HOUR_MS);
    const outcome = await rig.run(c.sourceId);
    expect(summaryOf(outcome)).toMatchObject({
      complete: true,
      counts: { missing: 3 },
    });
    const rows = await publications(c.sourceId);
    expect(rows.map((r) => [r.externalId, r.status])).toEqual([
      ['11', 'MISSING_AT_SOURCE'],
      ['12', 'MISSING_AT_SOURCE'],
      ['131', 'ACTIVE'],
      ['132', 'MISSING_AT_SOURCE'],
    ]);
    // Si el producto vuelve, la publicación vuelve a estar vigente (HU-024).
    store.products[0]!.status = 'publish';
    const again = await rig.run(c.sourceId);
    expect(summaryOf(again).counts.missing).toBe(0);
    expect(
      (await publications(c.sourceId)).find((r) => r.externalId === '12')
        ?.status,
    ).toBe('ACTIVE');
  });

  it('Reconciliación diaria: solo las variaciones publicadas son publicaciones', async () => {
    const c = await connected(
      sampleWooProducts(new Date(Date.now() - HOUR_MS)),
    );
    mock.store(WOO_HOST).products[2]!.variations![1]!.status = 'private';
    await rig.run(c.sourceId);
    expect((await publications(c.sourceId)).map((r) => r.externalId)).toEqual([
      '11',
      '12',
      '131',
    ]);
  });
});

describe('HU-032 WooCommerce: claves revocadas y errores', () => {
  it.each([[401], [403]])(
    'Claves revocadas: un %i deja la fuente REVOKED, sus publicaciones NOT_CURRENT y avisa al proveedor',
    async (status) => {
      const c = await connected();
      await rig.run(c.sourceId);
      t.mailer.clear();
      mock.store(WOO_HOST).forceStatus = status;
      t.clock.advance(HOUR_MS);
      const outcome = await rig.run(c.sourceId);
      expect(outcome).toMatchObject({
        status: 'FAILED',
        sourceStatus: 'REVOKED',
        exhausted: false,
        failure: {
          kind: 'PERMANENT',
          reason: 'AUTH_REJECTED',
          httpStatus: status,
        },
      });
      const source = await t.prisma.source.findUniqueOrThrow({
        where: { id: c.sourceId },
      });
      expect(source).toMatchObject({
        status: 'REVOKED',
        statusReason: 'AUTH_REJECTED',
      });
      // Se eliminan las credenciales guardadas y las publicaciones dejan de ser vigentes.
      expect(await t.prisma.sourceCredential.count()).toBe(0);
      const rows = await publications(c.sourceId);
      expect(rows).toHaveLength(4);
      expect(rows.every((r) => r.status === 'NOT_CURRENT')).toBe(true);
      // Un 401/403 no se reintenta: la corrida es permanente.
      const run = await t.prisma.syncRun.findFirstOrThrow({
        where: { sourceId: c.sourceId, status: 'FAILED' },
      });
      expect(run).toMatchObject({
        failureKind: 'PERMANENT',
        errorCode: `HTTP_${status}`,
      });
      // Se avisa al proveedor (solo a los OWNER) y al staff, sin claves.
      const toOwner = t.mailer.to(c.owner.email);
      expect(toOwner).toHaveLength(1);
      expect(toOwner[0]?.subject).toContain('WooCommerce');
      expect(toOwner[0]?.text).toContain('revocada');
      expect(t.mailer.to(c.manager.email)).toHaveLength(0);
      expect(t.mailer.to(c.viewer.email)).toHaveLength(0);
      expect(t.mailer.to(c.admin.email)).toHaveLength(1);
      expect(JSON.stringify(t.mailer.outbox)).not.toContain(c.consumerKey);
    },
  );

  it('Claves revocadas: el comerciante elimina la clave en WooCommerce y la siguiente sincronización lo detecta', async () => {
    const c = await connected();
    await rig.run(c.sourceId);
    mock.revokeKey(WOO_HOST, c.consumerKey);
    t.clock.advance(HOUR_MS);
    const outcome = await rig.run(c.sourceId, { scope: 'INCREMENTAL' });
    expect(outcome).toMatchObject({
      status: 'FAILED',
      sourceStatus: 'REVOKED',
    });
    expect(t.mailer.to(c.owner.email)).toHaveLength(1);
    // Una fuente revocada no vuelve a sincronizar ni a avisar.
    mock.requests.length = 0;
    const again = await rig.run(c.sourceId);
    expect(again).toMatchObject({ status: 'SKIPPED' });
    expect(mock.requests).toHaveLength(0);
    expect(t.mailer.to(c.owner.email)).toHaveLength(1);
  });

  it('Errores: 429 con Retry-After y 5xx son transitorios y no revocan nada', async () => {
    const c = await connected();
    await rig.run(c.sourceId);
    const store = mock.store(WOO_HOST);
    store.forceStatus = 429;
    store.retryAfter = 120;
    const limited = await rig.run(c.sourceId);
    expect(limited.status).toBe('RETRY');
    expect(failureOf(limited)).toMatchObject({
      kind: 'TRANSIENT',
      code: 'HTTP_429',
      retryAfterMs: 120_000,
    });
    store.forceStatus = 503;
    store.retryAfter = null;
    expect(failureOf(await rig.run(c.sourceId))).toMatchObject({
      kind: 'TRANSIENT',
      code: 'HTTP_503',
    });
    // Agotados los 5 intentos queda FAILED, pero la fuente sigue activa.
    const last = await rig.run(c.sourceId, { attempt: 5 });
    expect(last).toMatchObject({ status: 'FAILED', exhausted: true });
    const source = await t.prisma.source.findUniqueOrThrow({
      where: { id: c.sourceId },
    });
    expect(source.status).toBe('ACTIVE');
    expect(await t.prisma.sourceCredential.count()).toBe(1);
    expect(
      (await publications(c.sourceId)).every((r) => r.status === 'ACTIVE'),
    ).toBe(true);
    // El proveedor no recibe un aviso de revocación por un error transitorio.
    expect(t.mailer.to(c.owner.email)).toHaveLength(0);
  });

  it('Protección SSRF: una tienda cuyo dominio pasa a resolver a una IP privada no se sincroniza', async () => {
    const c = await connected();
    const credentials = t.app.get(WooCommerceCredentialService);
    // El dominio de la fuente ahora resuelve a 10.0.0.5 (rebinding).
    await t.prisma.source.update({
      where: { id: c.sourceId },
      data: { domain: PRIVATE_DNS_HOST },
    });
    await credentials.saveKeys(c.sourceId, {
      origin: `https://${PRIVATE_DNS_HOST}`,
      consumerKey: `ck_${'a'.repeat(40)}`,
      consumerSecret: `cs_${'b'.repeat(40)}`,
      keyId: 1,
      permissions: 'read',
    });
    mock.requests.length = 0;
    const outcome = await rig.run(c.sourceId);
    expect(outcome).toMatchObject({
      status: 'FAILED',
      failure: { kind: 'PERMANENT', code: 'EGRESS_BLOCKED_ADDRESS' },
    });
    expect(mock.requests).toHaveLength(0);
  });

  it('Protección SSRF: unas claves guardadas para otro origen nunca se envían', async () => {
    const c = await connected();
    const credentials = t.app.get(WooCommerceCredentialService);
    await credentials.saveKeys(c.sourceId, {
      origin: 'https://otra.woo.test',
      consumerKey: `ck_${'a'.repeat(40)}`,
      consumerSecret: `cs_${'b'.repeat(40)}`,
      keyId: 1,
      permissions: 'read',
    });
    mock.requests.length = 0;
    const outcome = await rig.run(c.sourceId);
    expect(outcome).toMatchObject({
      status: 'FAILED',
      failure: { kind: 'PERMANENT', code: 'ORIGIN_MISMATCH' },
    });
    expect(mock.requests).toHaveLength(0);
  });
});

describe('HU-032 WooCommerce: credenciales nunca expuestas', () => {
  it('Credenciales nunca expuestas: ni en logs, corridas, auditoría ni correos de la sincronización', async () => {
    const c = await connected();
    const keys = await t.app
      .get(WooCommerceCredentialService)
      .loadKeys(c.sourceId);
    const secrets = [
      keys!.consumerKey,
      keys!.consumerSecret,
      Buffer.from(`${keys!.consumerKey}:${keys!.consumerSecret}`).toString(
        'base64',
      ),
    ];
    await rig.run(c.sourceId);
    mock.store(WOO_HOST).forceStatus = 503;
    await rig.run(c.sourceId, { scope: 'INCREMENTAL' });
    mock.store(WOO_HOST).forceStatus = 401;
    await rig.run(c.sourceId);
    const everything = [
      rig.logs.text(),
      JSON.stringify(await t.prisma.syncRun.findMany()),
      JSON.stringify(await t.prisma.auditEvent.findMany()),
      JSON.stringify(t.mailer.outbox),
      JSON.stringify(await t.prisma.publicationVersion.findMany()),
      JSON.stringify(await t.prisma.source.findMany()),
      JSON.stringify(await t.prisma.staffNotification.findMany()),
    ].join('\n');
    for (const secret of secrets) {
      expect(everything).not.toContain(secret);
    }
  });
});
