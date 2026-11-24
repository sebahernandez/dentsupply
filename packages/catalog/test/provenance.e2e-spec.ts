import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ConnectorRegistry,
  MapperRegistry,
  MapperRegistryError,
  RemapService,
  type ConnectorMapper,
  type SyncExecutor,
} from '../src/index.js';
import { resetDatabase, seedCanonical } from './support/harness.js';
import {
  TestStoreConnector,
  createAdmin,
  createSyncHarness,
  json,
  realEgressTo,
  startMockServer,
  storeMapper,
  type MockServer,
  type SyncHarness,
} from './support/sync-harness.js';

const s: SyncHarness = createSyncHarness();
const { h } = s;
let server: MockServer;
let executor: SyncExecutor;
let sourceId: string;
let adminId: string;

/** What the store returned, with fields the mapper never reads. */
const ORIGINAL = {
  id: 'p1',
  name: 'Anestesia Ejemplo 2% caja 50 carpules 1,8 ml',
  price: 12990,
  stock: 7,
  vendorInternalNote: 'campo que el mapeador no usa',
  nested: { variants: [{ sku: 'X-1', weightGrams: 120 }] },
};

beforeAll(async () => {
  server = await startMockServer((_req, res) =>
    json(res, 200, { items: [ORIGINAL] }),
  );
});
afterAll(async () => {
  await server.close();
  await h.close();
});

function wireMapper(mapper: ConnectorMapper) {
  const connector = new TestStoreConnector(realEgressTo(server), mapper, {
    apiVersion: '2026-10',
  });
  executor = s.executorWith({
    connectors: new ConnectorRegistry().register('SHOPIFY', connector),
  });
}

const remapWith = (mapper: ConnectorMapper) =>
  new RemapService({
    store: h.store,
    mappers: new MapperRegistry().register(mapper),
    clock: h.clock,
  });

beforeEach(async () => {
  await resetDatabase(h.prisma);
  h.clock.set(new Date().toISOString());
  adminId = (await createAdmin(h, 'Admin Uno')).id;
  const supplier = await h.prisma.supplier.create({
    data: { name: 'Proveedor Ejemplo', kind: 'ASSOCIATE' },
  });
  sourceId = (
    await s.registry.register(adminId, {
      supplierId: supplier.id,
      name: 'Tienda',
      kind: 'SHOPIFY',
      domain: 'https://tienda.myshopify.com',
    })
  ).id;
  wireMapper(storeMapper('SHOPIFY', 'shopify-store@1'));
});

const versions = () =>
  h.prisma.publicationVersion.findMany({ orderBy: { createdAt: 'asc' } });

describe('HU-037 Original antes de transformar', () => {
  it('guarda el contenido tal como llegó y recién después lo mapea y normaliza', async () => {
    await executor.execute({ sourceId });
    const [version] = await versions();
    expect(version?.raw).toEqual(ORIGINAL);
    const publication = await h.prisma.publication.findFirstOrThrow({});
    // What is derived comes from that original.
    expect(publication.title).toBe(ORIGINAL.name);
    expect(publication.normalizerVersion).not.toBe('');
    expect(publication.mapperVersion).toBe('shopify-store@1');
  });

  it('aunque el mapeador falle, el original queda guardado y el ítem se marca inválido', async () => {
    server.setHandler((_req, res) =>
      json(res, 200, { items: [{ id: 'roto', broken: true, extra: [1, 2] }] }),
    );
    await executor.execute({ sourceId });
    const publication = await h.prisma.publication.findFirstOrThrow({});
    expect(publication.status).toBe('INVALID');
    const [version] = await versions();
    expect(version?.raw).toEqual({ id: 'roto', broken: true, extra: [1, 2] });
    expect((await h.prisma.syncRun.findFirstOrThrow({})).errorCodes).toEqual({
      MAPPING_FAILED: 1,
    });
    server.setHandler((_req, res) => json(res, 200, { items: [ORIGINAL] }));
  });
});

describe('HU-037 Origen técnico', () => {
  it('cada versión indica tipo de fuente, endpoint, versión de API, fecha, ejecución y versión del mapeador', async () => {
    const before = h.clock.now();
    await executor.execute({ sourceId });
    const run = await h.prisma.syncRun.findFirstOrThrow({});
    const [version] = await versions();
    expect(version).toMatchObject({
      sourceKind: 'SHOPIFY',
      endpoint: 'https://tienda.example.test/products?page=1',
      apiVersion: '2026-10',
      mapperVersion: 'shopify-store@1',
      syncRunId: run.id,
    });
    expect(version?.fetchedAt).toBeInstanceOf(Date);
    expect(
      Math.abs((version?.fetchedAt?.getTime() ?? 0) - before.getTime()),
    ).toBeLessThan(60_000);
  });

  it('el endpoint guardado no lleva credenciales (el token viaja solo en la cabecera)', async () => {
    await executor.execute({ sourceId });
    const [version] = await versions();
    expect(JSON.stringify(version)).not.toMatch(/token|secret|authorization/i);
  });

  it('las versiones siguen siendo inmutables: la base rechaza modificarlas o borrarlas', async () => {
    await executor.execute({ sourceId });
    const before = JSON.stringify(await versions());
    // The trigger raises restrict_violation, which Prisma reports as a
    // constraint error: either way the statement is rejected.
    await expect(
      h.prisma.publicationVersion.updateMany({
        data: { mapperVersion: 'otra@9' },
      }),
    ).rejects.toThrow();
    await expect(h.prisma.publicationVersion.deleteMany({})).rejects.toThrow();
    expect(JSON.stringify(await versions())).toBe(before);
  });

  it('un cambio del contenido agrega una versión con la procedencia de esa corrida', async () => {
    await executor.execute({ sourceId });
    h.clock.advanceMinutes(60);
    server.setHandler((_req, res) =>
      json(res, 200, { items: [{ ...ORIGINAL, price: 13990 }] }),
    );
    await executor.execute({ sourceId });
    const list = await versions();
    expect(list).toHaveLength(2);
    expect(new Set(list.map((v) => v.syncRunId)).size).toBe(2);
    expect(list.every((v) => v.sourceKind === 'SHOPIFY')).toBe(true);
    server.setHandler((_req, res) => json(res, 200, { items: [ORIGINAL] }));
  });
});

describe('HU-037 Volver a derivar desde el original', () => {
  it('con el mapeador corregido recalcula los campos desde el original más reciente sin tocar versiones ni la verificación', async () => {
    // v1 has a bug: it multiplies every price by 10.
    wireMapper(storeMapper('SHOPIFY', 'shopify-store@1', 10));
    await executor.execute({ sourceId });
    const publication = await h.prisma.publication.findFirstOrThrow({});
    const offerBefore = await h.prisma.offer.findFirstOrThrow({});
    expect(offerBefore.price?.toString()).toBe('129900');
    const versionsBefore = JSON.stringify(await versions());

    h.clock.advanceMinutes(60);
    const summary = await remapWith(
      storeMapper('SHOPIFY', 'shopify-store@2'),
    ).remapSource(sourceId);
    expect(summary).toMatchObject({
      mapperVersion: 'shopify-store@2',
      examined: 1,
      remapped: 1,
      failed: 0,
    });
    const offer = await h.prisma.offer.findFirstOrThrow({
      include: { history: true },
    });
    expect(offer.price?.toString()).toBe('12990');
    // The wrong value is in the history; the verification date is untouched
    // (a remap verifies nothing).
    expect(offer.history.map((e) => e.price?.toString())).toEqual(['129900']);
    expect(offer.verifiedAt).toEqual(offerBefore.verifiedAt);
    expect(
      (
        await h.prisma.publication.findUniqueOrThrow({
          where: { id: publication.id },
        })
      ).mapperVersion,
    ).toBe('shopify-store@2');
    // The immutable originals are exactly as they were.
    expect(JSON.stringify(await versions())).toBe(versionsBefore);
  });

  it('es idempotente: lo ya derivado con el mapeador actual no se vuelve a tocar', async () => {
    await executor.execute({ sourceId });
    const mapper = storeMapper('SHOPIFY', 'shopify-store@1');
    expect(await remapWith(mapper).remapSource(sourceId)).toMatchObject({
      remapped: 0,
      upToDate: 1,
    });
    expect(
      await remapWith(mapper).remapSource(sourceId, { force: true }),
    ).toMatchObject({ remapped: 1, upToDate: 0 });
  });

  it('respeta las correcciones manuales de normalización y de vínculo (HU-029)', async () => {
    await seedCanonical(h);
    wireMapper(storeMapper('SHOPIFY', 'shopify-store@1', 10));
    await executor.execute({ sourceId });
    await h.matching.matchSource(sourceId);
    const publication = await h.prisma.publication.findFirstOrThrow({});
    const reviewer = await h.prisma.user.create({
      data: {
        name: 'Revisora',
        email: 'revisora@example.test',
        emailVerified: true,
      },
    });
    const variant = await h.prisma.canonicalVariant.findFirstOrThrow({});
    await h.review.correctNormalization(reviewer.id, publication.id, {
      unitsPerPack: 50,
      packType: 'caja',
      reason: 'La caja trae 50 carpules',
    });
    await h.review.setLink(reviewer.id, publication.id, {
      variantId: variant.id,
      level: 'EXACT',
      reason: 'Confirmado con la ficha del fabricante',
    });
    const manualLinkBefore =
      await h.prisma.publicationMatchLink.findFirstOrThrow({
        where: { publicationId: publication.id, validTo: null },
      });

    await remapWith(storeMapper('SHOPIFY', 'shopify-store@2')).remapSource(
      sourceId,
    );
    await h.matching.matchSource(sourceId);

    const after = await h.prisma.publication.findUniqueOrThrow({
      where: { id: publication.id },
    });
    expect(after).toMatchObject({
      overrideUnitsPerPack: 50,
      overridePackType: 'caja',
    });
    const manualLinkAfter =
      await h.prisma.publicationMatchLink.findFirstOrThrow({
        where: { publicationId: publication.id, validTo: null },
      });
    expect(manualLinkAfter.id).toBe(manualLinkBefore.id);
    expect(manualLinkAfter.origin).toBe('MANUAL');
    // The fixed price was derived.
    expect((await h.prisma.offer.findFirstOrThrow({})).price?.toString()).toBe(
      '12990',
    );
  });

  it('recupera lo que un mapeador roto había dejado inválido', async () => {
    const broken: ConnectorMapper = {
      ...storeMapper('SHOPIFY', 'shopify-store@1'),
      map: () => {
        throw new Error('bug');
      },
    };
    wireMapper(broken);
    await executor.execute({ sourceId });
    expect((await h.prisma.publication.findFirstOrThrow({})).status).toBe(
      'INVALID',
    );
    expect(await h.prisma.offer.count()).toBe(0);
    await remapWith(storeMapper('SHOPIFY', 'shopify-store@2')).remapSource(
      sourceId,
    );
    const fixed = await h.prisma.publication.findFirstOrThrow({});
    expect(fixed).toMatchObject({ status: 'ACTIVE', title: ORIGINAL.name });
    expect(await h.prisma.offer.count()).toBe(1);
    expect(await h.prisma.publicationVersion.count()).toBe(1);
  });

  it('si el mapeador sigue sin poder leer el original, deja la publicación como estaba', async () => {
    await executor.execute({ sourceId });
    const before = await h.prisma.publication.findFirstOrThrow({});
    const broken: ConnectorMapper = {
      ...storeMapper('SHOPIFY', 'shopify-store@2'),
      map: () => {
        throw new Error('bug');
      },
    };
    expect(await remapWith(broken).remapSource(sourceId)).toMatchObject({
      failed: 1,
      remapped: 0,
    });
    const after = await h.prisma.publication.findFirstOrThrow({});
    expect(after.title).toBe(before.title);
    expect(after.mapperVersion).toBe('shopify-store@1');
  });

  it('no corre al mismo tiempo que una sincronización de la misma fuente', async () => {
    await executor.execute({ sourceId });
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    server.setHandler((_req, res) => {
      void gate.then(() => json(res, 200, { items: [ORIGINAL] }));
    });
    const sync = executor.execute({ sourceId });
    // Let the sync take the lock before the remap asks for it.
    await new Promise((r) => setTimeout(r, 150));
    let remapDone = false;
    const remap = remapWith(storeMapper('SHOPIFY', 'shopify-store@2'))
      .remapSource(sourceId)
      .then(() => (remapDone = true));
    await new Promise((r) => setTimeout(r, 150));
    expect(remapDone).toBe(false);
    release();
    await Promise.all([sync, remap]);
    expect(remapDone).toBe(true);
    server.setHandler((_req, res) => json(res, 200, { items: [ORIGINAL] }));
  });
});

describe('HU-037 Atributos no usados se conservan', () => {
  it('los campos que el mapeador no usa quedan en el original, disponibles para futuros mapeos', async () => {
    await executor.execute({ sourceId });
    const [version] = await versions();
    const raw = version?.raw as typeof ORIGINAL;
    expect(raw.vendorInternalNote).toBe('campo que el mapeador no usa');
    expect(raw.nested.variants[0]).toEqual({ sku: 'X-1', weightGrams: 120 });
    // A future mapper that does read them sees them after a remap.
    const future: ConnectorMapper = {
      ...storeMapper('SHOPIFY', 'shopify-store@2'),
      map: (payload) => ({
        ...storeMapper('SHOPIFY', 'x@1').map(payload),
        sku: (payload as typeof ORIGINAL).nested.variants[0]!.sku,
      }),
    };
    await remapWith(future).remapSource(sourceId);
    expect((await h.prisma.publication.findFirstOrThrow({})).sku).toBe('X-1');
  });
});

describe('HU-037 Sin datos personales de la tienda', () => {
  it('un conector solo puede pedir productos e inventario: clientes y pedidos se rechazan', () => {
    const registry = new MapperRegistry();
    for (const resource of ['customers', 'orders', 'checkouts']) {
      expect(() =>
        registry.register({
          ...storeMapper('SHOPIFY', 'x@1'),
          resources: ['products', resource as 'products'],
        }),
      ).toThrow(MapperRegistryError);
    }
    expect(() =>
      registry.register({
        ...storeMapper('SHOPIFY', 'x@1'),
        resources: ['products', 'inventory'],
      }),
    ).not.toThrow();
  });

  it('lo guardado es exactamente la respuesta de productos e inventario de la tienda', async () => {
    await executor.execute({ sourceId });
    const stored = (await versions()).map((v) => v.raw);
    expect(stored).toEqual([ORIGINAL]);
    expect(JSON.stringify(stored)).not.toMatch(/customer|order|email|phone/i);
    // The connector only ever requested the products endpoint.
    expect(server.requests.every((r) => r.url?.startsWith('/products'))).toBe(
      true,
    );
  });
});
