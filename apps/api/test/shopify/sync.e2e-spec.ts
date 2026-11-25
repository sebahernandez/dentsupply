import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Writable } from 'node:stream';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  backoffDelayMs,
  classifyError,
  deriveStockPresentation,
  type ExecutionOutcome,
} from '@dentsupply/catalog';
import { createEgressClient } from '@dentsupply/egress';
import {
  SHOPIFY_API_VERSION,
  ShopifyGraphqlClient,
  ShopifyOAuthError,
  exchangeAuthorizationCode,
  type StoredShopifyToken,
} from '@dentsupply/integrations';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import type { Actor } from '../support/clinics.js';
import {
  MockShopify,
  egressTo,
  type MockProduct,
} from '../support/mock-shopify.js';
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
const HOUR_MS = 3_600_000;

const apiLogs: string[] = [];
let t: TestApp;
let mock: MockShopify;
let egress: ReturnType<typeof egressTo>;
let rig: SyncRig;

beforeAll(async () => {
  mock = new MockShopify();
  await mock.start();
  egress = egressTo(mock);
  const logStream = new Writable({
    write(chunk: Buffer, _enc, cb) {
      apiLogs.push(chunk.toString());
      cb();
    },
  });
  t = await createTestApp({}, { shopifyEgress: egress, logStream });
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
  rig.sleeps.length = 0;
  apiLogs.length = 0;
});

interface Connected {
  supplierId: string;
  sourceId: string;
  owner: Actor;
  admin: Actor;
}

async function connected(
  products: MockProduct[] = sampleProducts(),
): Promise<Connected> {
  const owner = await supplierUser(t, 'Dueña de Alfa');
  const admin = await platformAdmin(t);
  const { supplierId } = await createSupplier(t, owner);
  await registerShopifyApp(admin, supplierId);
  mock.addShop(SHOP, {
    clientId: CLIENT_ID,
    clientSecret: CLIENT_SECRET,
    products,
  });
  const { sourceId } = await connectShop(t, owner, mock, supplierId, SHOP);
  return { supplierId, sourceId, owner, admin };
}

const variant = (n: number, price = '1000.0') => ({
  id: `gid://shopify/ProductVariant/${n}`,
  title: `Variante ${n}`,
  sku: `SKU-${n}`,
  price,
  inventoryQuantity: n,
  tracked: true,
});

function failureOf(outcome: ExecutionOutcome) {
  if (outcome.status !== 'RETRY' && outcome.status !== 'FAILED') {
    throw new Error(`expected a failure, got ${outcome.status}`);
  }
  return outcome.failure;
}

describe('HU-031 Shopify: sincronización', () => {
  it('Sincronización completa: mapea precios en CLP y stock CONFIRMED', async () => {
    const c = await connected();
    const outcome = await rig.run(c.sourceId);
    expect(outcome.status).toBe('COMPLETED');
    if (outcome.status !== 'COMPLETED') return;
    expect(outcome.summary.counts).toMatchObject({
      itemsSeen: 3,
      created: 3,
      invalid: 0,
    });
    expect(outcome.summary.complete).toBe(true);

    const rows = await t.prisma.publication.findMany({
      where: { sourceId: c.sourceId },
      include: { offer: true },
      orderBy: { externalId: 'asc' },
    });
    expect(
      rows.map((r) => [r.externalId, r.status, r.sku, r.gtin, r.title]),
    ).toEqual([
      [
        'gid://shopify/ProductVariant/11',
        'ACTIVE',
        'RES-A2',
        '7801234567890',
        'Resina Compuesta Flow - A2',
      ],
      [
        'gid://shopify/ProductVariant/12',
        'ACTIVE',
        'RES-A3',
        null,
        'Resina Compuesta Flow - A3',
      ],
      [
        'gid://shopify/ProductVariant/21',
        'ACTIVE',
        'ACI-37',
        null,
        'Ácido grabador 37% jeringa',
      ],
    ]);
    // Precios en pesos chilenos: sin decimales y con la moneda de la tienda.
    expect(
      rows.map((r) => [r.offer?.price?.toString(), r.offer?.currency]),
    ).toEqual([
      ['12990', 'CLP'],
      ['13990', 'CLP'],
      ['4990', 'CLP'],
    ]);
    expect(rows.some((r) => r.needsReview.includes('AMBIGUOUS_PRICE'))).toBe(
      false,
    );

    const [tracked, untracked, soldOut] = rows.map((r) => r.offer!);
    const stock = (offer: typeof tracked) =>
      deriveStockPresentation({
        stockState: offer!.stockState,
        stockQuantity: offer!.stockQuantity?.toString() ?? null,
        inventoryTracked: offer!.inventoryTracked,
        isPrivateIntegration: true,
        verifiedAt: offer!.verifiedAt,
        latestRun: { status: 'COMPLETED', startedAt: new Date() },
        now: new Date(),
      });
    // Con seguimiento de inventario: cantidad exacta y stock CONFIRMED.
    expect(tracked?.stockQuantity?.toString()).toBe('10');
    expect(stock(tracked)).toEqual({
      state: 'CONFIRMED',
      availability: 'AVAILABLE',
    });
    // Con seguimiento y cantidad cero: CONFIRMED "sin stock".
    expect(stock(soldOut)).toEqual({
      state: 'CONFIRMED',
      availability: 'OUT_OF_STOCK',
    });
    // Sin seguimiento: solo REPORTED (disponibilidad declarada, sin cantidad).
    expect(untracked?.stockQuantity).toBeNull();
    expect(untracked?.inventoryTracked).toBe(false);
    expect(stock(untracked)).toEqual({
      state: 'REPORTED',
      availability: 'AVAILABLE',
    });
  });

  it('Sincronización completa: un precio «12990.00» de la API de Shopify en CLP se guarda como 12990', async () => {
    const products = sampleProducts();
    products[0]!.variants[0]!.price = '12990.00';
    products[0]!.variants[1]!.price = '13990.000';
    const c = await connected(products);
    await rig.run(c.sourceId);
    const rows = await t.prisma.publication.findMany({
      where: { sourceId: c.sourceId },
      include: { offer: true },
      orderBy: { externalId: 'asc' },
    });
    // Los ceros decimales de un decimal de máquina no vuelven ambiguo el
    // precio: queda 12990 y no «Precio por consultar».
    expect(rows.map((r) => r.offer?.price?.toString())).toEqual([
      '12990',
      '13990',
      '4990',
    ]);
    expect(rows.some((r) => r.needsReview.includes('AMBIGUOUS_PRICE'))).toBe(
      false,
    );
    // El original se conserva tal como llegó.
    const version = await t.prisma.publicationVersion.findFirstOrThrow({
      where: { publicationId: rows[0]!.id },
    });
    expect(version.raw).toMatchObject({ variant: { price: '12990.00' } });
  });

  it('Sincronización completa: un precio con decimales en CLP es ambiguo y va a revisión', async () => {
    const products = sampleProducts();
    products[1]!.variants[0]!.price = '4990.50';
    const c = await connected(products);
    await rig.run(c.sourceId);
    const row = await t.prisma.publication.findFirstOrThrow({
      where: { externalId: 'gid://shopify/ProductVariant/21' },
      include: { offer: true },
    });
    expect(row.offer?.price).toBeNull();
    expect(row.needsReview).toContain('AMBIGUOUS_PRICE');
  });

  it('Sincronización completa: guarda el original y su procedencia antes de mapear', async () => {
    const c = await connected();
    await rig.run(c.sourceId);
    const version = await t.prisma.publicationVersion.findFirstOrThrow({
      where: { publication: { externalId: 'gid://shopify/ProductVariant/11' } },
    });
    expect(version).toMatchObject({
      sourceKind: 'SHOPIFY',
      endpoint: `https://${SHOP}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`,
      apiVersion: '2026-10',
      mapperVersion: 'shopify@1',
    });
    expect(version.syncRunId).toBeTruthy();
    // El nodo GraphQL tal como llegó (sin tocar), con campos que el mapeador no usa.
    expect(version.raw).toMatchObject({
      shop: { currencyCode: 'CLP', myshopifyDomain: SHOP },
      product: {
        id: 'gid://shopify/Product/1',
        vendor: 'Marca Ejemplo A',
        status: 'ACTIVE',
      },
      variant: {
        id: 'gid://shopify/ProductVariant/11',
        price: '12990.0',
        inventoryQuantity: 10,
        inventoryItem: { tracked: true },
      },
    });
    // El endpoint guardado no lleva credenciales ni parámetros.
    expect(version.endpoint).not.toMatch(/token|secret|\?/i);
  });

  it('Sincronización completa: paginación por cursor de productos y variantes', async () => {
    const products: MockProduct[] = Array.from({ length: 23 }, (_, i) => ({
      id: `gid://shopify/Product/${100 + i}`,
      title: `Producto ${i}`,
      handle: `producto-${i}`,
      variants: [variant(1000 + i * 10)],
    }));
    // Un producto con 60 variantes: sus páginas se leen aparte (25 + 25 + 10).
    products[5] = {
      ...products[5]!,
      variants: Array.from({ length: 60 }, (_, i) => variant(5000 + i)),
    };
    const c = await connected(products);
    const outcome = await rig.run(c.sourceId);
    expect(outcome.status).toBe('COMPLETED');
    expect(
      await t.prisma.publication.count({ where: { sourceId: c.sourceId } }),
    ).toBe(22 + 60);
    expect(mock.operations('ShopifyProductsPage')).toHaveLength(3);
    expect(mock.operations('ShopifyVariantsPage')).toHaveLength(2);
    // Cada página usa los cursores que entregó Shopify.
    const afters = mock
      .operations('ShopifyProductsPage')
      .map((r) => r.variables.after);
    expect(afters[0]).toBeNull();
    expect(afters[1]).toBeTruthy();
    expect(afters[2]).toBeTruthy();
    // Una corrida completa detecta lo que desapareció de la tienda.
    mock.shop(SHOP).products.splice(0, 1);
    const second = await rig.run(c.sourceId);
    expect(second.status).toBe('COMPLETED');
    if (second.status === 'COMPLETED')
      expect(second.summary.counts.missing).toBe(1);
  });

  it('Sincronización completa: reintento ante throttling (THROTTLED) con espera en el sitio', async () => {
    const c = await connected();
    mock.shop(SHOP).throttle = { remaining: 1, restoreRate: 1000 };
    const outcome = await rig.run(c.sourceId);
    expect(outcome.status).toBe('COMPLETED');
    expect(rig.sleeps).toHaveLength(1);
    expect(rig.sleeps[0]).toBeGreaterThanOrEqual(1000);
    // La misma página se pidió dos veces; nada quedó duplicado.
    expect(
      mock.operations('ShopifyProductsPage').length,
    ).toBeGreaterThanOrEqual(2);
    expect(await t.prisma.publication.count()).toBe(3);
  });

  it('Sincronización completa: un throttling que no cede es transitorio y se reintenta con espera (7b)', async () => {
    const c = await connected();
    mock.shop(SHOP).throttle = { remaining: 99, restoreRate: 1 };
    const outcome = await rig.run(c.sourceId, 1);
    expect(outcome.status).toBe('RETRY');
    const failure = failureOf(outcome);
    expect(failure).toMatchObject({
      code: 'SHOPIFY_THROTTLED',
      kind: 'TRANSIENT',
    });
    expect(failure.retryAfterMs).toBeGreaterThan(60_000);
    // El backoff de la cola respeta lo que pide Shopify (nunca menos).
    expect(backoffDelayMs(1, failure, () => 0)).toBe(failure.retryAfterMs);
    // La fuente no cambia de estado y no se marca nada como desaparecido.
    const source = await t.prisma.source.findUniqueOrThrow({
      where: { id: c.sourceId },
    });
    expect(source.status).toBe('ACTIVE');
    // Al ceder el límite, el siguiente intento completa.
    mock.shop(SHOP).throttle.remaining = 0;
    expect((await rig.run(c.sourceId, 2)).status).toBe('COMPLETED');
    // Tras agotar los 5 intentos, queda FAILED y se avisa al staff.
    mock.shop(SHOP).throttle.remaining = 99;
    const last = await rig.run(c.sourceId, 5);
    expect(last).toMatchObject({
      status: 'FAILED',
      exhausted: true,
      sourceStatus: null,
    });
  });

  it('Sincronización completa: un 5xx es transitorio', async () => {
    const c = await connected();
    mock.shop(SHOP).forceStatus = 503;
    const outcome = await rig.run(c.sourceId);
    expect(outcome.status).toBe('RETRY');
    expect(failureOf(outcome)).toMatchObject({
      code: 'HTTP_503',
      kind: 'TRANSIENT',
    });
  });

  it.each([401, 403])(
    'Sincronización completa: un %s es permanente y deja la fuente REVOKED',
    async (status) => {
      const c = await connected();
      expect((await rig.run(c.sourceId)).status).toBe('COMPLETED');
      mock.shop(SHOP).forceStatus = status;
      const outcome = await rig.run(c.sourceId);
      expect(outcome).toMatchObject({
        status: 'FAILED',
        sourceStatus: 'REVOKED',
      });
      expect(failureOf(outcome)).toMatchObject({
        kind: 'PERMANENT',
        reason: 'AUTH_REJECTED',
      });
      const source = await t.prisma.source.findUniqueOrThrow({
        where: { id: c.sourceId },
      });
      expect(source.status).toBe('REVOKED');
      // Las credenciales se eliminan y las publicaciones pasan a NOT_CURRENT.
      expect(await t.prisma.sourceCredential.count()).toBe(0);
      const publications = await t.prisma.publication.findMany();
      expect(publications).toHaveLength(3);
      expect(publications.every((p) => p.status === 'NOT_CURRENT')).toBe(true);
      // No se reintenta y se avisa al staff.
      const admin = await t.prisma.user.findUniqueOrThrow({
        where: { id: c.admin.userId },
      });
      expect(t.mailer.to(admin.email)).toHaveLength(1);
    },
  );

  it('Sincronización completa: un token revocado en la tienda (401) deja la fuente REVOKED', async () => {
    const c = await connected();
    mock.shop(SHOP).validTokens.clear();
    const outcome = await rig.run(c.sourceId);
    expect(outcome).toMatchObject({
      status: 'FAILED',
      sourceStatus: 'REVOKED',
    });
  });

  describe('Token que expira', () => {
    it('se renueva antes de vencer y el nuevo se guarda cifrado', async () => {
      const c = await connected();
      const before = (await rig.credentials.loadToken(
        c.sourceId,
      )) as StoredShopifyToken;
      t.clock.advance(HOUR_MS);
      const outcome = await rig.run(c.sourceId);
      expect(outcome.status).toBe('COMPLETED');
      const refreshes = mock.operations('oauth:refresh');
      expect(refreshes).toHaveLength(1);
      expect(refreshes[0]?.form).toMatchObject({
        grant_type: 'refresh_token',
        refresh_token: before.refreshToken,
        client_id: CLIENT_ID,
        client_secret: CLIENT_SECRET,
      });
      const after = (await rig.credentials.loadToken(
        c.sourceId,
      )) as StoredShopifyToken;
      expect(after.accessToken).not.toBe(before.accessToken);
      expect(after.refreshToken).not.toBe(before.refreshToken);
      // La API se consultó con el token nuevo.
      expect(mock.operations('ShopifyProductsPage')[0]?.token).toBe(
        after.accessToken,
      );
      const row = await t.prisma.sourceCredential.findFirstOrThrow();
      expect(row.ciphertext).not.toContain(after.accessToken);
      // Otro uso inmediato no renueva de nuevo.
      await rig.run(c.sourceId);
      expect(mock.operations('oauth:refresh')).toHaveLength(1);
    });

    it('si el refresh token fue rechazado, la fuente queda REVOKED', async () => {
      const c = await connected();
      mock.shop(SHOP).validRefreshTokens.clear();
      t.clock.advance(HOUR_MS);
      const outcome = await rig.run(c.sourceId);
      expect(outcome).toMatchObject({
        status: 'FAILED',
        sourceStatus: 'REVOKED',
      });
      expect(await t.prisma.sourceCredential.count()).toBe(0);
    });
  });

  describe('Planificación', () => {
    it('la reconciliación completa se pide cada 24 horas; un refresco por webhook no la pospone', async () => {
      const c = await connected();
      await rig.run(c.sourceId);
      // La conexión ya pidió una (con su fecha) y la corrida ocurrió ahora.
      expect(await rig.scheduler.tick()).toEqual([]);
      t.clock.advance(23 * HOUR_MS);
      // Un refresco de un producto a las 23 h...
      await postWebhook(
        t,
        mock.webhook(SHOP, 'products/update', { id: 1 }),
      ).expect(200);
      await rig.drainRefreshes();
      t.clock.advance(2 * HOUR_MS);
      // ...no cuenta como la sincronización completa: a las 25 h toca.
      expect(await rig.scheduler.tick()).toEqual([c.sourceId]);
    });
  });

  it('Cliente SSRF: ninguna llamada sale sin pasar por el cliente de egress', async () => {
    const c = await connected();
    await rig.run(c.sourceId);
    // Todo lo que llegó a la tienda (OAuth, GraphQL, webhooks) pasó por el cliente.
    expect(mock.requests.length).toBeGreaterThan(0);
    expect(egress.calls.length).toBe(mock.requests.length);
    for (const call of egress.calls) {
      expect(call.url.startsWith('https://')).toBe(true);
      expect(new URL(call.url).hostname).toBe(SHOP);
    }
    // El código de las integraciones no abre conexiones por su cuenta.
    const roots = [
      fileURLToPath(
        new URL('../../../../packages/integrations/src/', import.meta.url),
      ),
      fileURLToPath(new URL('../../src/integrations/', import.meta.url)),
    ];
    const files = roots.flatMap((root) =>
      readdirSync(root, { recursive: true, encoding: 'utf8' })
        .filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'))
        .map((name) => join(root, name)),
    );
    expect(files.length).toBeGreaterThan(10);
    for (const file of files) {
      const source = readFileSync(file, 'utf8');
      expect(source, file).not.toMatch(/\bfetch\s*\(/);
      expect(source, file).not.toMatch(
        /from ['"](undici|node:https?|node:net|node:tls|axios|got)['"]/,
      );
      expect(source, file).not.toMatch(/\bXMLHttpRequest\b/);
    }
  });

  it('Cliente SSRF: una tienda que resuelve a una IP privada no se contacta', async () => {
    const calls: string[] = [];
    const guarded = createEgressClient({
      userAgent: 'DentSupplyBot/1.0 (+http://localhost:3000/bot)',
      env: { NODE_ENV: 'production' },
      resolver: async (host) => {
        calls.push(host);
        return [{ address: '10.0.0.5', family: 4 }];
      },
    });
    await expect(
      new ShopifyGraphqlClient(guarded, SHOP, 'token').query(
        'query ShopifyShop { shop { currencyCode } }',
      ),
    ).rejects.toMatchObject({ name: 'EgressError', code: 'BLOCKED_ADDRESS' });
    // Es un error de política (no transitorio): no se reintenta y no cambia la fuente.
    const failure = classifyError(
      await new ShopifyGraphqlClient(guarded, SHOP, 'token')
        .query('query ShopifyShop { shop { currencyCode } }')
        .catch((e: unknown) => e),
    );
    expect(failure).toMatchObject({ kind: 'PERMANENT', reason: 'OTHER' });
    // El canje del código tampoco sale: no se guarda ningún token.
    await expect(
      exchangeAuthorizationCode(
        guarded,
        SHOP,
        { clientId: 'a', clientSecret: 'b' },
        'code',
      ),
    ).rejects.toBeInstanceOf(ShopifyOAuthError);
    expect(mock.requests).toHaveLength(0);
    expect(calls.length).toBeGreaterThan(0);
  });

  it('Credenciales nunca expuestas', async () => {
    const c = await connected();
    const http: string[] = [];
    const keep = (body: unknown, headers: unknown = {}) =>
      http.push(JSON.stringify({ body, headers }));
    keep(
      (
        await c.admin
          .req('get', `/platform/suppliers/${c.supplierId}/shopify-app`)
          .expect(200)
      ).body,
    );
    const overview = await c.owner
      .req('get', `/suppliers/${c.supplierId}/overview`)
      .expect(200);
    keep(overview.body, overview.headers);
    const list = await c.owner
      .req('get', `/suppliers/${c.supplierId}/sources`)
      .expect(200);
    keep(list.body);
    const platform = await c.admin
      .req('get', `/platform/sources/${c.sourceId}`)
      .expect(200);
    keep(platform.body);
    expect(platform.body.source.hasCredential).toBe(true);
    // Sincronización, refresco por webhook, renovación de token y desinstalación.
    await rig.run(c.sourceId);
    t.clock.advance(HOUR_MS);
    const webhookRes = await postWebhook(
      t,
      mock.webhook(SHOP, 'products/update', { id: 1 }),
    ).expect(200);
    keep(webhookRes.body, webhookRes.headers);
    await rig.drainRefreshes();
    const rejected = await postWebhook(
      t,
      mock.webhook(SHOP, 'products/update', { id: 1 }, { signature: 'mala' }),
    ).expect(401);
    keep(rejected.body, rejected.headers);
    mock.shop(SHOP).forceStatus = 401;
    await rig.run(c.sourceId);

    const shop = mock.shop(SHOP);
    const secrets = [...new Set([...shop.issued, CLIENT_SECRET])];
    expect(secrets.length).toBeGreaterThan(5);
    const surfaces: Record<string, string> = {
      respuestas: http.join('\n'),
      logsApi: apiLogs.join(''),
      logsSincronizacion: rig.logs.text(),
      auditoria: JSON.stringify(await t.prisma.auditEvent.findMany()),
      corridas: JSON.stringify(await t.prisma.syncRun.findMany()),
      avisos: JSON.stringify(await t.prisma.staffNotification.findMany()),
      correos: JSON.stringify(t.mailer.outbox),
      fuentes: JSON.stringify(await t.prisma.source.findMany()),
      entregas: JSON.stringify(await t.prisma.webhookDelivery.findMany()),
      versiones: JSON.stringify(await t.prisma.publicationVersion.findMany()),
    };
    for (const [name, text] of Object.entries(surfaces)) {
      expect(text.length, name).toBeGreaterThan(2);
      for (const secret of secrets) {
        expect(text, `${name} contiene un secreto`).not.toContain(secret);
      }
    }
    // El registro de cada petición no incluye la firma ni el token de las cabeceras.
    expect(apiLogs.join('')).not.toMatch(/x-shopify-access-token/i);
  });

  it('Credenciales nunca expuestas: las tablas con cifrado solo guardan texto cifrado', async () => {
    const c = await connected();
    const token = (await rig.credentials.loadToken(
      c.sourceId,
    )) as StoredShopifyToken;
    const rows = JSON.stringify([
      await t.prisma.sourceCredential.findMany(),
      await t.prisma.shopifyApp.findMany(),
    ]);
    for (const secret of [
      token.accessToken,
      token.refreshToken as string,
      CLIENT_SECRET,
    ]) {
      expect(rows).not.toContain(secret);
    }
    // Una fila movida a otra fuente no se puede descifrar (AAD ligado a la fila).
    const other = await t.prisma.source.create({
      data: {
        supplierId: c.supplierId,
        name: 'Otra',
        kind: 'SHOPIFY',
        isPrivateIntegration: true,
        domain: 'otra.myshopify.com',
      },
    });
    await t.prisma.sourceCredential.updateMany({
      where: { sourceId: c.sourceId },
      data: { sourceId: other.id },
    });
    await expect(rig.credentials.loadToken(other.id)).rejects.toMatchObject({
      code: 'AUTHENTICATION_FAILED',
    });
  });
});
