import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import type { Actor } from '../support/clinics.js';
import { MockShopify, egressTo } from '../support/mock-shopify.js';
import {
  CLIENT_ID,
  CLIENT_SECRET,
  connectShop,
  createSyncRig,
  postWebhook,
  registerShopifyApp,
  sampleProducts,
  type SyncRig,
} from '../support/shopify.js';
import {
  createSupplier,
  platformAdmin,
  supplierUser,
} from '../support/suppliers.js';

const SHOP = 'tienda-alfa.myshopify.com';
const PRODUCT = 'gid://shopify/Product/1';

let t: TestApp;
let mock: MockShopify;
let egress: ReturnType<typeof egressTo>;
let rig: SyncRig;

beforeAll(async () => {
  mock = new MockShopify();
  await mock.start();
  egress = egressTo(mock);
  t = await createTestApp({}, { shopifyEgress: egress });
  rig = createSyncRig(t, egress);
});
afterAll(async () => {
  await t.close();
  await mock.stop();
});
beforeEach(async () => {
  await resetDatabase(t.prisma);
  t.mailer.clear();
  t.clock.reset();
  mock.shops.clear();
  mock.requests.length = 0;
  egress.calls.length = 0;
});

interface Connected {
  supplierId: string;
  sourceId: string;
  owner: Actor;
  admin: Actor;
}

/** A connected store whose first full sync already ran. */
async function connected(): Promise<Connected> {
  const owner = await supplierUser(t, 'Dueña de Alfa');
  const admin = await platformAdmin(t);
  const { supplierId } = await createSupplier(t, owner);
  await registerShopifyApp(admin, supplierId);
  mock.addShop(SHOP, {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    products: sampleProducts(),
  });
  const { sourceId } = await connectShop(t, owner, mock, supplierId, SHOP);
  const outcome = await rig.run(sourceId);
  expect(outcome.status).toBe('COMPLETED');
  mock.requests.length = 0;
  return { supplierId, sourceId, owner, admin };
}

const post = (hook: ReturnType<MockShopify['webhook']>) => postWebhook(t, hook);

const refreshRequests = () => t.prisma.shopifyRefreshRequest.findMany();
const deliveries = () => t.prisma.webhookDelivery.count();
const offerOf = async (externalId: string) =>
  (
    await t.prisma.publication.findFirstOrThrow({
      where: { externalId },
      include: { offer: true },
    })
  ).offer!;

describe('HU-031 Shopify: webhooks', () => {
  it('Webhook con firma válida', async () => {
    const c = await connected();
    // El payload dice otra cosa: es solo una pista, el dato se lee de la API.
    mock.shop(SHOP).products[0]!.variants[0]!.price = '15990.0';
    mock.shop(SHOP).products[0]!.variants[0]!.inventoryQuantity = 3;
    const hook = mock.webhook(SHOP, 'products/update', {
      id: 1,
      admin_graphql_api_id: PRODUCT,
      title: 'Título falso del payload',
      variants: [{ id: 11, price: '1.00' }],
    });
    await post(hook).expect(200);

    // Solo se encola la actualización de esa publicación; nada cambió aún.
    const queued = await refreshRequests();
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      sourceId: c.sourceId,
      kind: 'PRODUCT',
      resourceId: PRODUCT,
      enqueuedAt: null,
    });
    expect(
      (await offerOf('gid://shopify/ProductVariant/11')).price?.toString(),
    ).toBe('12990');

    // El worker la ejecuta leyendo el estado actual desde la API.
    const outcomes = await rig.drainRefreshes();
    expect(outcomes).toHaveLength(1);
    expect(outcomes[0]).toMatchObject({ status: 'COMPLETED' });
    expect(mock.operations('ShopifyProduct')).toHaveLength(1);
    const offer = await offerOf('gid://shopify/ProductVariant/11');
    expect(offer.price?.toString()).toBe('15990');
    expect(offer.stockQuantity?.toString()).toBe('3');
    const publication = await t.prisma.publication.findFirstOrThrow({
      where: { externalId: 'gid://shopify/ProductVariant/11' },
    });
    expect(publication.title).toBe('Resina Compuesta Flow - A2');
    // La corrida de refresco no cuenta como sincronización completa.
    const runs = await t.prisma.syncRun.findMany({
      orderBy: { startedAt: 'asc' },
    });
    expect(runs.map((r) => [r.scope, r.status, r.complete])).toEqual([
      ['FULL', 'COMPLETED', true],
      ['PRODUCT', 'COMPLETED', false],
    ]);
    // Las demás publicaciones no se tocaron ni se marcaron como desaparecidas.
    const others = await t.prisma.publication.findMany({
      where: { status: { not: 'ACTIVE' } },
    });
    expect(others).toHaveLength(0);
  });

  it('Webhook con firma válida: el inventario resuelve su producto desde la API', async () => {
    const c = await connected();
    mock.shop(SHOP).products[1]!.variants[0]!.inventoryQuantity = 25;
    const hook = mock.webhook(SHOP, 'inventory_levels/update', {
      inventory_item_id: 21,
      location_id: 1,
      available: 999,
    });
    await post(hook).expect(200);
    const queued = await refreshRequests();
    expect(queued[0]).toMatchObject({
      sourceId: c.sourceId,
      kind: 'INVENTORY_ITEM',
      resourceId: 'gid://shopify/InventoryItem/21',
    });
    await rig.drainRefreshes();
    expect(mock.operations('ShopifyInventoryItemProduct')).toHaveLength(1);
    const offer = await offerOf('gid://shopify/ProductVariant/21');
    // La cantidad viene de la API (25), no del payload (999).
    expect(offer.stockQuantity?.toString()).toBe('25');
    expect(offer.stockState).toBe('IN_STOCK');
  });

  it('Webhook con firma válida: un producto eliminado deja sus publicaciones como desaparecidas', async () => {
    await connected();
    mock.shop(SHOP).products.splice(0, 1);
    await post(mock.webhook(SHOP, 'products/delete', { id: 1 })).expect(200);
    const [outcome] = await rig.drainRefreshes();
    expect(outcome).toMatchObject({ status: 'COMPLETED' });
    const publications = await t.prisma.publication.findMany({
      orderBy: { externalId: 'asc' },
    });
    expect(publications.map((p) => [p.externalId, p.status])).toEqual([
      ['gid://shopify/ProductVariant/11', 'MISSING_AT_SOURCE'],
      ['gid://shopify/ProductVariant/12', 'MISSING_AT_SOURCE'],
      ['gid://shopify/ProductVariant/21', 'ACTIVE'],
    ]);
  });

  describe('Webhook con firma inválida', () => {
    type Case = [
      string,
      (
        hook: ReturnType<MockShopify['webhook']>,
      ) => ReturnType<MockShopify['webhook']>,
    ];
    const cases: Case[] = [
      [
        'sin firma',
        (hook) => {
          const { 'x-shopify-hmac-sha256': _h, ...headers } = hook.headers;
          return { ...hook, headers };
        },
      ],
      [
        'firma vacía',
        (hook) => ({
          ...hook,
          headers: { ...hook.headers, 'x-shopify-hmac-sha256': '' },
        }),
      ],
      [
        'firma incorrecta',
        (hook) => ({
          ...hook,
          headers: { ...hook.headers, 'x-shopify-hmac-sha256': 'AAAA' },
        }),
      ],
      [
        'firmado con otro secreto',
        () =>
          mock.webhook(
            SHOP,
            'products/update',
            { id: 1 },
            { secret: 'otro-secreto-cualquiera' },
          ),
      ],
      [
        'cuerpo alterado después de firmar',
        (hook) => ({ ...hook, body: hook.body.replace('1', '2') }),
      ],
      [
        'JSON re-serializado con espacios (no son los bytes firmados)',
        (hook) => ({
          ...hook,
          body: JSON.stringify(JSON.parse(hook.body), null, 2),
        }),
      ],
      [
        'tienda desconocida',
        (hook) => ({
          ...hook,
          headers: {
            ...hook.headers,
            'x-shopify-shop-domain': 'otra-tienda.myshopify.com',
          },
        }),
      ],
      [
        'tienda con dominio inválido',
        (hook) => ({
          ...hook,
          headers: {
            ...hook.headers,
            'x-shopify-shop-domain': `${SHOP}.attacker.example`,
          },
        }),
      ],
    ];
    it.each(cases)('%s', async (_name, tamper) => {
      await connected();
      const hook = tamper(mock.webhook(SHOP, 'products/update', { id: 1 }));
      const res = await post(hook);
      expect(res.status).toBe(401);
      // No se procesó nada: ni entrega registrada ni refresco en cola.
      expect(await deliveries()).toBe(0);
      expect(await refreshRequests()).toHaveLength(0);
      expect(await t.prisma.webhookResourceMarker.count()).toBe(0);
    });

    it('un webhook de desinstalación sin firma no revoca la fuente', async () => {
      const c = await connected();
      const hook = mock.webhook(
        SHOP,
        'app/uninstalled',
        {},
        { signature: null },
      );
      await post(hook).expect(401);
      const source = await t.prisma.source.findUniqueOrThrow({
        where: { id: c.sourceId },
      });
      expect(source.status).toBe('ACTIVE');
      expect(await t.prisma.sourceCredential.count()).toBe(1);
    });
  });

  describe('Webhook duplicado o fuera de orden', () => {
    it('un webhook ya recibido se descarta sin cambiar datos', async () => {
      await connected();
      const hook = mock.webhook(
        SHOP,
        'products/update',
        { id: 1 },
        { webhookId: 'wh-repetido' },
      );
      await post(hook).expect(200);
      await rig.drainRefreshes();
      const before = await offerOf('gid://shopify/ProductVariant/11');
      mock.shop(SHOP).products[0]!.variants[0]!.price = '19990.0';
      // Mismo identificador de entrega (reintento de Shopify): se descarta.
      await post(hook).expect(200);
      expect(await refreshRequests()).toHaveLength(1);
      expect(await rig.drainRefreshes()).toHaveLength(0);
      const after = await offerOf('gid://shopify/ProductVariant/11');
      expect(after.price?.toString()).toBe(before.price?.toString());
      expect(await deliveries()).toBe(1);
    });

    it('el mismo webhook entregado 5 veces en paralelo produce un solo efecto', async () => {
      await connected();
      const hook = mock.webhook(
        SHOP,
        'products/update',
        { id: 1 },
        { webhookId: 'wh-paralelo' },
      );
      const responses = await Promise.all(
        Array.from({ length: 5 }, () => post(hook)),
      );
      // Shopify always gets a 200: the duplicates are acknowledged and dropped.
      expect(responses.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
      expect(await deliveries()).toBe(1);
      expect(await refreshRequests()).toHaveLength(1);
      expect(await rig.drainRefreshes()).toHaveLength(1);
      expect(mock.operations('ShopifyProduct')).toHaveLength(1);
    });

    it('uno más antiguo que el último procesado para ese producto se descarta', async () => {
      await connected();
      const newer = new Date('2026-11-24T15:00:00Z');
      const older = new Date('2026-11-24T14:00:00Z');
      await post(
        mock.webhook(
          SHOP,
          'products/update',
          { id: 1 },
          { triggeredAt: newer },
        ),
      ).expect(200);
      await rig.drainRefreshes();
      mock.shop(SHOP).products[0]!.variants[0]!.price = '19990.0';
      // Llega tarde un evento más antiguo (otro identificador de entrega).
      await post(
        mock.webhook(
          SHOP,
          'products/update',
          { id: 1 },
          { triggeredAt: older },
        ),
      ).expect(200);
      expect(await refreshRequests()).toHaveLength(1);
      expect(await rig.drainRefreshes()).toHaveLength(0);
      expect(
        (await offerOf('gid://shopify/ProductVariant/11')).price?.toString(),
      ).toBe('12990');
      // Se registró la entrega (no se reprocesa), pero no cambió ningún dato.
      expect(await deliveries()).toBe(2);
      // Uno posterior sí se procesa.
      await post(
        mock.webhook(
          SHOP,
          'products/update',
          { id: 1 },
          { triggeredAt: new Date('2026-11-24T16:00:00Z') },
        ),
      ).expect(200);
      await rig.drainRefreshes();
      expect(
        (await offerOf('gid://shopify/ProductVariant/11')).price?.toString(),
      ).toBe('19990');
    });

    it('el orden se lleva por producto: un evento antiguo de otro producto sí se procesa', async () => {
      await connected();
      await post(
        mock.webhook(
          SHOP,
          'products/update',
          { id: 1 },
          { triggeredAt: new Date('2026-11-24T15:00:00Z') },
        ),
      ).expect(200);
      await post(
        mock.webhook(
          SHOP,
          'products/update',
          { id: 2 },
          { triggeredAt: new Date('2026-11-24T14:00:00Z') },
        ),
      ).expect(200);
      const queued = await refreshRequests();
      expect(queued.map((r) => r.resourceId).sort()).toEqual([
        'gid://shopify/Product/1',
        'gid://shopify/Product/2',
      ]);
    });

    it('varios eventos del mismo producto antes de ejecutarse se funden en un solo refresco', async () => {
      await connected();
      const base = new Date('2026-11-24T15:00:00Z').getTime();
      for (let i = 0; i < 3; i += 1) {
        await post(
          mock.webhook(
            SHOP,
            'products/update',
            { id: 1 },
            { triggeredAt: new Date(base + i * 1000) },
          ),
        ).expect(200);
      }
      expect(await refreshRequests()).toHaveLength(1);
    });

    it('los identificadores vencidos se olvidan (TTL)', async () => {
      await connected();
      const hook = mock.webhook(
        SHOP,
        'products/update',
        { id: 1 },
        { webhookId: 'wh-viejo' },
      );
      await post(hook).expect(200);
      await t.prisma.webhookDelivery.updateMany({
        data: { expiresAt: new Date(Date.now() - 1000) },
      });
      await post(
        mock.webhook(
          SHOP,
          'products/update',
          { id: 2 },
          { webhookId: 'wh-nuevo' },
        ),
      ).expect(200);
      const ids = (await t.prisma.webhookDelivery.findMany()).map(
        (d) => d.deliveryId,
      );
      expect(ids).toEqual(['wh-nuevo']);
    });
  });

  it('Desinstalación de la app', async () => {
    const c = await connected();
    const before = await t.prisma.publication.count({
      where: { sourceId: c.sourceId, status: 'ACTIVE' },
    });
    expect(before).toBe(3);
    await post(mock.webhook(SHOP, 'app/uninstalled', {})).expect(200);

    // El token se elimina, la fuente pasa a REVOKED y sus publicaciones a NOT_CURRENT.
    expect(await t.prisma.sourceCredential.count()).toBe(0);
    const source = await t.prisma.source.findUniqueOrThrow({
      where: { id: c.sourceId },
    });
    expect(source).toMatchObject({
      status: 'REVOKED',
      statusReason: 'APP_UNINSTALLED',
    });
    const publications = await t.prisma.publication.findMany({
      where: { sourceId: c.sourceId },
    });
    // Conservadas como históricas: no se borra ninguna.
    expect(publications).toHaveLength(3);
    expect(publications.every((p) => p.status === 'NOT_CURRENT')).toBe(true);
    expect(await t.prisma.publicationVersion.count()).toBeGreaterThanOrEqual(3);
    // Auditado y avisado al staff.
    const audit = await t.prisma.auditEvent.findFirstOrThrow({
      where: { action: 'source.revoked' },
    });
    expect(audit.targetId).toBe(c.sourceId);
    const admin = await t.prisma.user.findUniqueOrThrow({
      where: { id: c.admin.userId },
    });
    expect(t.mailer.to(admin.email)).toHaveLength(1);
    // Sin token no se sincroniza ni se refresca nada.
    await post(mock.webhook(SHOP, 'products/update', { id: 1 })).expect(200);
    expect(await refreshRequests()).toHaveLength(0);
    expect((await rig.run(c.sourceId)).status).toBe('SKIPPED');
    // Reenviar el mismo aviso no cambia nada.
    await post(mock.webhook(SHOP, 'app/uninstalled', {})).expect(200);
  });

  describe('Webhooks de privacidad', () => {
    it('customers/data_request y customers/redact se confirman sin guardar datos de clientes', async () => {
      const c = await connected();
      const tablesBefore = await t.prisma.$queryRaw<{ table_name: string }[]>`
        SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_name ~ '(customer|order|checkout|cart)'`;
      // No existe ninguna tabla de clientes ni de pedidos.
      expect(tablesBefore).toEqual([]);
      for (const topic of ['customers/data_request', 'customers/redact']) {
        const res = await post(
          mock.webhook(SHOP, topic, {
            shop_id: 1,
            shop_domain: SHOP,
            customer: {
              id: 77,
              email: 'cliente@example.test',
              phone: '+56911112222',
            },
            orders_requested: [1001],
          }),
        ).expect(200);
        expect(res.body).toEqual({ received: true });
      }
      // La conexión sigue intacta y nada del cliente quedó en la base.
      const source = await t.prisma.source.findUniqueOrThrow({
        where: { id: c.sourceId },
      });
      expect(source.status).toBe('ACTIVE');
      expect(await t.prisma.sourceCredential.count()).toBe(1);
      const audits = await t.prisma.auditEvent.findMany({
        where: { action: { startsWith: 'shopify.customers_' } },
      });
      expect(audits.map((a) => a.action).sort()).toEqual([
        'shopify.customers_data_request',
        'shopify.customers_redact',
      ]);
      const dump = JSON.stringify({
        audits,
        deliveries: await t.prisma.webhookDelivery.findMany(),
        versions: await t.prisma.publicationVersion.findMany(),
      });
      expect(dump).not.toContain('cliente@example.test');
      expect(dump).not.toContain('+56911112222');
    });

    it('shop/redact elimina las credenciales y los datos de conexión de esa tienda', async () => {
      const c = await connected();
      await post(mock.webhook(SHOP, 'products/update', { id: 1 })).expect(200);
      expect(await t.prisma.webhookResourceMarker.count()).toBe(1);
      await post(
        mock.webhook(SHOP, 'shop/redact', { shop_id: 1, shop_domain: SHOP }),
      ).expect(200);
      expect(await t.prisma.sourceCredential.count()).toBe(0);
      expect(await t.prisma.webhookResourceMarker.count()).toBe(0);
      expect(await refreshRequests()).toHaveLength(0);
      expect(
        await t.prisma.shopifyOAuthState.count({ where: { shop: SHOP } }),
      ).toBe(0);
      const source = await t.prisma.source.findUniqueOrThrow({
        where: { id: c.sourceId },
      });
      expect(source.status).toBe('REVOKED');
      // Verificar la firma sigue siendo posible (el secreto es de la app del proveedor).
      await post(
        mock.webhook(
          SHOP,
          'shop/redact',
          { shop_id: 1 },
          { signature: 'mala' },
        ),
      ).expect(401);
    });

    it('los webhooks de privacidad sin firma válida responden 401', async () => {
      await connected();
      for (const topic of [
        'customers/data_request',
        'customers/redact',
        'shop/redact',
      ]) {
        await post(mock.webhook(SHOP, topic, {}, { signature: null })).expect(
          401,
        );
        await post(
          mock.webhook(SHOP, topic, {}, { secret: 'otro-secreto-cualquiera' }),
        ).expect(401);
      }
      expect(await t.prisma.sourceCredential.count()).toBe(1);
    });

    it('los originales guardados solo contienen productos e inventario', async () => {
      await connected();
      const versions = await t.prisma.publicationVersion.findMany();
      expect(versions.length).toBeGreaterThan(0);
      for (const version of versions) {
        const raw = version.raw as Record<string, unknown>;
        expect(Object.keys(raw).sort()).toEqual(['product', 'shop', 'variant']);
      }
      expect(JSON.stringify(versions)).not.toMatch(/customer|email|order/i);
      // Y las consultas que se enviaron nunca piden clientes ni pedidos.
      const queries = await import('@dentsupply/integrations');
      for (const doc of [
        queries.PRODUCTS_PAGE_QUERY,
        queries.VARIANTS_PAGE_QUERY,
        queries.PRODUCT_QUERY,
        queries.INVENTORY_ITEM_PRODUCT_QUERY,
        queries.SHOP_QUERY,
      ]) {
        expect(doc).not.toMatch(/customer|order|email|phone|address/i);
      }
    });
  });
});
