import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SubscriptionLifecycleService } from '@dentsupply/catalog';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import { CatalogSeeder } from '../support/catalog.js';
import { signedInUser } from '../support/clinics.js';
import { DAY_MS } from '../support/clock.js';
import {
  compare,
  seedOffer,
  seedVersion,
  supplier,
} from '../support/comparison.js';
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

let t: TestApp;
let mock: MockShopify;
let egress: ReturnType<typeof egressTo>;
let rig: SyncRig;
let lifecycle: SubscriptionLifecycleService;

beforeAll(async () => {
  mock = new MockShopify();
  await mock.start();
  egress = egressTo(mock);
  t = await createTestApp({}, { shopifyEgress: egress });
  rig = createSyncRig(t, egress);
  lifecycle = t.app.get(SubscriptionLifecycleService);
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

async function connected() {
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
  expect((await rig.run(sourceId)).status).toBe('COMPLETED');
  mock.requests.length = 0;
  return { owner, admin, supplierId, sourceId };
}

describe('HU-056 Vencimiento de la suscripción', () => {
  it('un webhook de una integración SUSPENDIDA se verifica (HMAC) pero no se procesa', async () => {
    const c = await connected();
    await t.prisma.source.update({
      where: { id: c.sourceId },
      data: { status: 'SUSPENDED' },
    });
    const hook = mock.webhook(SHOP, 'products/update', {
      id: 1,
      admin_graphql_api_id: 'gid://shopify/Product/1',
    });
    await postWebhook(t, hook).expect(200);
    expect(await t.prisma.shopifyRefreshRequest.count()).toBe(0);
    expect(mock.requests).toHaveLength(0);
    // Verified, so the delivery is recorded; a bad signature is still rejected.
    expect(await t.prisma.webhookDelivery.count()).toBe(1);
    await postWebhook(t, {
      ...hook,
      headers: { ...hook.headers, 'x-shopify-hmac-sha256': 'AAAA' },
    }).expect(401);
  });

  it('las publicaciones no vigentes salen de la búsqueda y las comparaciones guardadas no cambian', async () => {
    const c = await connected();
    const buyer = await signedInUser(t);
    const search = async () =>
      (await buyer.req('post', '/search', { query: 'resina' }).expect(200))
        .body;
    const offers = (body: { results: { offers: unknown[] }[] }) =>
      body.results.flatMap((r) => r.offers).length;
    expect(offers(await search())).toBeGreaterThan(0);

    // A comparison saved before the expiry.
    const alfa = supplier('Proveedor Alfa');
    const version = await seedVersion(t, buyer, [
      { description: 'Resina A2', offers: [seedOffer(alfa)] },
    ]);
    const run = await compare(buyer, version).expect(201);
    const before = (
      await buyer
        .req('get', `/lists/${version.listId}/comparisons/${run.body.run.id}`)
        .expect(200)
    ).body;

    t.clock.advance(400 * DAY_MS);
    await lifecycle.sweep(t.clock.now());
    expect(
      await t.prisma.publication.count({
        where: { sourceId: c.sourceId, status: 'ACTIVE' },
      }),
    ).toBe(0);
    expect(offers(await search())).toBe(0);

    const after = (
      await buyer
        .req('get', `/lists/${version.listId}/comparisons/${run.body.run.id}`)
        .expect(200)
    ).body;
    expect(after).toEqual(before);
  });

  it('la actualización de listas usa el mismo motor de búsqueda que solo ve publicaciones vigentes', async () => {
    const seeder = new CatalogSeeder(t.prisma);
    const source = await seeder.source('Tienda', 'ASSOCIATE');
    await seeder.publish(source.sourceId, [
      { id: 'x-1', title: 'Resina Ejemplo Flow A2 jeringa 4 g' },
    ]);
    const buyer = await signedInUser(t);
    const found = (
      await buyer.req('post', '/search', { query: 'resina' }).expect(200)
    ).body.results.length;
    expect(found).toBeGreaterThan(0);
    await t.prisma.publication.updateMany({
      data: { status: 'NOT_CURRENT' },
    });
    const none = (
      await buyer.req('post', '/search', { query: 'resina' }).expect(200)
    ).body.results.length;
    expect(none).toBe(0);
  });

  it('un refresh token de Shopify vencido (90 días) deja la integración en "requiere reconexión"', async () => {
    const c = await connected();
    t.clock.advance(91 * DAY_MS);
    const outcome = await rig.run(c.sourceId);
    expect(outcome.status).not.toBe('COMPLETED');
    const source = await t.prisma.source.findUniqueOrThrow({
      where: { id: c.sourceId },
    });
    expect(source.status).toBe('REVOKED');
    const detail = await c.owner
      .req('get', `/suppliers/${c.supplierId}/integrations/${c.sourceId}`)
      .expect(200);
    expect(detail.body.health).toBe('REQUIRES_RECONNECT');
  });
});
