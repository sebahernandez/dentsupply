import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ShopifyCredentialService } from '@dentsupply/integrations';
import {
  WEB_ORIGIN,
  createTestApp,
  login,
  resetDatabase,
  type TestApp,
} from '../support/app.js';
import { actorFrom, type Actor } from '../support/clinics.js';
import { DAY_MS } from '../support/clock.js';
import { MockShopify, egressTo } from '../support/mock-shopify.js';
import {
  CLIENT_ID,
  CLIENT_SECRET,
  callback,
  connectShop,
  registerShopifyApp,
  startConnect,
} from '../support/shopify.js';
import {
  addSupplierMember,
  createSupplier,
  platformAdmin,
  supplierUser,
} from '../support/suppliers.js';

const SHOP = 'tienda-alfa.myshopify.com';

let t: TestApp;
let mock: MockShopify;
let egress: ReturnType<typeof egressTo>;

beforeAll(async () => {
  mock = new MockShopify();
  await mock.start();
  egress = egressTo(mock);
  t = await createTestApp({}, { shopifyEgress: egress });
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

interface World {
  supplierId: string;
  owner: Actor;
  manager: Actor;
  viewer: Actor;
  admin: Actor;
}

async function world(
  options: { subscribed?: boolean; app?: boolean } = {},
): Promise<World> {
  const owner = await supplierUser(t, 'Dueña de Alfa');
  const manager = await supplierUser(t, 'Gestora de Alfa');
  const viewer = await supplierUser(t, 'Lector de Alfa');
  const admin = await platformAdmin(t);
  const { supplierId } = await createSupplier(t, owner, {
    subscribed: options.subscribed ?? true,
  });
  await addSupplierMember(t, supplierId, manager, 'MANAGER');
  await addSupplierMember(t, supplierId, viewer, 'VIEWER');
  if (options.app !== false) await registerShopifyApp(admin, supplierId);
  mock.addShop(SHOP, { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET });
  return { supplierId, owner, manager, viewer, admin };
}

const sources = () => t.prisma.source.findMany({ where: { kind: 'SHOPIFY' } });
const credentials = () => t.prisma.sourceCredential.findMany();
const landing = (location: string) => {
  const url = new URL(location);
  return {
    origin: url.origin,
    path: url.pathname,
    shopify: url.searchParams.get('shopify'),
    code: url.searchParams.get('code'),
  };
};

describe('HU-031 Shopify: conexión', () => {
  it('Conectar una tienda', async () => {
    const w = await world();
    const started = await startConnect(w.owner, mock, w.supplierId, SHOP);
    const authorize = new URL(started.authorizationUrl);
    expect(authorize.origin).toBe(`https://${SHOP}`);
    expect(authorize.pathname).toBe('/admin/oauth/authorize');
    expect(authorize.searchParams.get('client_id')).toBe(CLIENT_ID);
    expect(authorize.searchParams.get('redirect_uri')).toBe(
      `${t.config.authUrl}/integrations/shopify/callback`,
    );
    expect(started.state.length).toBeGreaterThanOrEqual(40);

    const res = await callback(w.owner, started.callbackQuery()).expect(302);
    expect(landing(res.headers.location as string)).toEqual({
      origin: WEB_ORIGIN,
      path: '/supplier/integrations',
      shopify: 'connected',
      code: null,
    });

    // La fuente queda ACTIVE, privada, con el dominio de la tienda.
    const [source] = await sources();
    expect(source).toMatchObject({
      supplierId: w.supplierId,
      status: 'ACTIVE',
      isPrivateIntegration: true,
      domain: SHOP,
    });
    // El token se guarda cifrado (nunca en claro) y funciona contra la API.
    const [credential] = await credentials();
    expect(credential?.sourceId).toBe(source?.id);
    const stored = await t.app
      .get(ShopifyCredentialService)
      .loadToken(source!.id);
    expect(stored?.accessToken).toMatch(/^shpua_/);
    expect(stored?.refreshToken).toMatch(/^shprt_/);
    expect(credential?.ciphertext.startsWith('k1.')).toBe(true);
    expect(credential?.ciphertext).not.toContain(stored!.accessToken);
    expect(mock.shop(SHOP).validTokens.has(stored!.accessToken)).toBe(true);
    // Pide un token que expira (obligatorio para apps nuevas) con el secreto de la app.
    const exchange = mock.operations('oauth:code')[0];
    expect(exchange?.form).toMatchObject({
      client_id: CLIENT_ID,
      client_secret: CLIENT_SECRET,
      expiring: '1',
    });
    // Una sincronización completa queda en cola.
    const requests = await t.prisma.syncRequest.findMany();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      sourceId: source?.id,
      reason: 'SHOPIFY_CONNECTED',
      enqueuedAt: null,
    });
    // Webhooks de productos, inventario y desinstalación suscritos por GraphQL.
    expect([...mock.shop(SHOP).webhookTopics].sort()).toEqual([
      'APP_UNINSTALLED',
      'INVENTORY_LEVELS_UPDATE',
      'PRODUCTS_CREATE',
      'PRODUCTS_DELETE',
      'PRODUCTS_UPDATE',
    ]);
    // Auditado, sin secretos.
    const audit = await t.prisma.auditEvent.findFirstOrThrow({
      where: { action: 'supplier.integration.connect', result: 'success' },
    });
    expect(audit.actorUserId).toBe(w.owner.userId);
    expect(JSON.stringify(audit)).not.toContain(stored!.accessToken);
  });

  it('Conectar una tienda: si no se pueden suscribir los webhooks la conexión igual queda activa', async () => {
    const w = await world();
    mock.shop(SHOP).failWebhooks = true;
    const { sourceId } = await connectShop(
      t,
      w.owner,
      mock,
      w.supplierId,
      SHOP,
    );
    const source = await t.prisma.source.findUniqueOrThrow({
      where: { id: sourceId },
    });
    // La reconciliación diaria mantiene los datos al día aunque falten webhooks.
    expect(source.status).toBe('ACTIVE');
    expect(await credentials()).toHaveLength(1);
    expect(await t.prisma.syncRequest.count()).toBe(1);
  });

  it('Conectar una tienda: un MANAGER también puede conectar', async () => {
    const w = await world();
    const { sourceId } = await connectShop(
      t,
      w.manager,
      mock,
      w.supplierId,
      SHOP,
    );
    expect(sourceId).toBeTruthy();
    expect(await credentials()).toHaveLength(1);
  });

  it('Conectar una tienda: reconectar una tienda desinstalada reactiva la misma fuente', async () => {
    const w = await world();
    const first = await connectShop(t, w.owner, mock, w.supplierId, SHOP);
    await w.owner
      .req(
        'post',
        `/suppliers/${w.supplierId}/sources/${first.sourceId}/disconnect`,
      )
      .expect(200);
    expect(await credentials()).toHaveLength(0);
    const second = await connectShop(t, w.owner, mock, w.supplierId, SHOP);
    expect(second.sourceId).toBe(first.sourceId);
    const [source] = await sources();
    expect(source?.status).toBe('ACTIVE');
    expect(await credentials()).toHaveLength(1);
  });

  it('Scopes mínimos', async () => {
    const w = await world();
    const started = await startConnect(w.owner, mock, w.supplierId, SHOP);
    const scope = new URL(started.authorizationUrl).searchParams.get('scope');
    expect(scope?.split(',').sort()).toEqual([
      'read_inventory',
      'read_products',
    ]);
    expect(scope).not.toMatch(/write_/);
    expect(scope).not.toMatch(/(orders|customers)/);
    // Offline (sin grant_options[]=per-user).
    expect(new URL(started.authorizationUrl).search).not.toContain(
      'grant_options',
    );
  });

  it.each([
    ['menos scopes de los pedidos', 'read_products'],
    [
      'más scopes de los pedidos (escritura)',
      'read_products,read_inventory,write_products',
    ],
    ['otros scopes', 'read_orders,read_customers'],
  ])(
    'Scopes mínimos: si los scopes otorgados no coinciden (%s) la conexión no se completa',
    async (_name, granted) => {
      const w = await world();
      mock.shop(SHOP).grantScope = granted;
      const started = await startConnect(w.owner, mock, w.supplierId, SHOP);
      const res = await callback(w.owner, started.callbackQuery()).expect(302);
      expect(landing(res.headers.location as string)).toMatchObject({
        shopify: 'error',
        code: 'SCOPE_MISMATCH',
      });
      expect(await sources()).toHaveLength(0);
      expect(await credentials()).toHaveLength(0);
      expect(await t.prisma.syncRequest.count()).toBe(0);
      expect(mock.shop(SHOP).webhookTopics).toHaveLength(0);
    },
  );

  describe('Autorización rechazada o manipulada', () => {
    type Case = [
      string,
      string,
      (
        w: World,
        started: Awaited<ReturnType<typeof startConnect>>,
      ) => Promise<Record<string, string>>,
    ];
    const cases: Case[] = [
      [
        'state inexistente',
        'INVALID_STATE',
        async (_w, s) =>
          mock.authorize(SHOP, s.authorizationUrl, {
            state: 'inventado-por-el-atacante',
          }),
      ],
      [
        'state ausente',
        'INVALID_STATE',
        async (_w, s) => {
          const { state: _state, hmac: _hmac, ...rest } = s.callbackQuery();
          return mock.signedQuery(SHOP, rest);
        },
      ],
      [
        'firma HMAC incorrecta',
        'INVALID_SIGNATURE',
        async (_w, s) => ({ ...s.callbackQuery(), hmac: 'a'.repeat(64) }),
      ],
      [
        'firma HMAC calculada con otro secreto',
        'INVALID_SIGNATURE',
        async (_w, s) => {
          const { hmac: _h, ...rest } = s.callbackQuery();
          return {
            ...rest,
            hmac: (await import('@dentsupply/integrations')).signOAuthCallback(
              rest,
              'otro-secreto-cualquiera',
            ),
          };
        },
      ],
      [
        'parámetro alterado después de firmar',
        'INVALID_SIGNATURE',
        async (_w, s) => ({ ...s.callbackQuery(), timestamp: '1' }),
      ],
      [
        'dominio que no es myshopify.com',
        'INVALID_SHOP',
        async (_w, s) => {
          const { hmac: _h, shop: _s, ...rest } = s.callbackQuery();
          return mock.signedQuery(SHOP, {
            ...rest,
            shop: 'tienda-alfa.attacker.example',
          });
        },
      ],
      [
        'dominio con sufijo myshopify.com.atacante',
        'INVALID_SHOP',
        async (_w, s) => {
          const { hmac: _h, shop: _s, ...rest } = s.callbackQuery();
          return mock.signedQuery(SHOP, {
            ...rest,
            shop: `${SHOP}.attacker.example`,
          });
        },
      ],
      [
        'otra tienda myshopify distinta de la solicitada',
        'INVALID_SHOP',
        async (_w, s) => {
          const { hmac: _h, shop: _s, ...rest } = s.callbackQuery();
          return mock.signedQuery(SHOP, {
            ...rest,
            shop: 'otra-tienda.myshopify.com',
          });
        },
      ],
      [
        'autorización denegada por el comerciante',
        'DENIED',
        async (_w, s) =>
          mock.signedQuery(SHOP, {
            error: 'access_denied',
            error_description: 'The user denied the request',
            shop: SHOP,
            state: s.state,
            timestamp: '1700000000',
          }),
      ],
      [
        'sin código de autorización',
        'INVALID_REQUEST',
        async (_w, s) => {
          const { hmac: _h, code: _c, ...rest } = s.callbackQuery();
          return mock.signedQuery(SHOP, rest);
        },
      ],
    ];

    it.each(cases)('%s', async (_name, expected, tamper) => {
      const w = await world();
      const started = await startConnect(w.owner, mock, w.supplierId, SHOP);
      const query = await tamper(w, started);
      const res = await callback(w.owner, query).expect(302);
      expect(landing(res.headers.location as string)).toMatchObject({
        shopify: 'error',
        code: expected,
      });
      // No se guarda ningún token ni se crea la fuente, ni se cambia el token.
      expect(await sources()).toHaveLength(0);
      expect(await credentials()).toHaveLength(0);
      expect(await t.prisma.syncRequest.count()).toBe(0);
      // Y ni siquiera se canjeó el código en Shopify.
      expect(mock.operations('oauth:code')).toHaveLength(0);
      expect(mock.shop(SHOP).validTokens.size).toBe(0);
    });

    it('state reutilizado', async () => {
      const w = await world();
      const started = await startConnect(w.owner, mock, w.supplierId, SHOP);
      const query = started.callbackQuery();
      await callback(w.owner, query).expect(302);
      const [before] = await credentials();
      const replay = await callback(
        w.owner,
        mock.authorize(SHOP, started.authorizationUrl),
      ).expect(302);
      expect(landing(replay.headers.location as string)).toMatchObject({
        shopify: 'error',
        code: 'INVALID_STATE',
      });
      const [after] = await credentials();
      expect(after?.id).toBe(before?.id);
      expect(await sources()).toHaveLength(1);
      expect(mock.operations('oauth:code')).toHaveLength(1);
    });

    it('state vencido', async () => {
      const w = await world();
      const started = await startConnect(w.owner, mock, w.supplierId, SHOP);
      t.clock.advance(11 * 60_000);
      const res = await callback(w.owner, started.callbackQuery()).expect(302);
      expect(landing(res.headers.location as string).code).toBe(
        'INVALID_STATE',
      );
      expect(await sources()).toHaveLength(0);
      expect(await credentials()).toHaveLength(0);
    });

    it('state de otro usuario del mismo proveedor', async () => {
      const w = await world();
      const started = await startConnect(w.owner, mock, w.supplierId, SHOP);
      const res = await callback(w.manager, started.callbackQuery()).expect(
        302,
      );
      expect(landing(res.headers.location as string).code).toBe(
        'INVALID_STATE',
      );
      expect(await sources()).toHaveLength(0);
      // El state sigue siendo válido para quien lo inició.
      const ok = await callback(w.owner, started.callbackQuery()).expect(302);
      expect(landing(ok.headers.location as string).shopify).toBe('connected');
    });

    it('state de otra sesión del mismo usuario', async () => {
      const w = await world();
      const started = await startConnect(w.owner, mock, w.supplierId, SHOP);
      const otherCookie = await login(t, w.owner.email, w.owner.password);
      const otherSession = actorFrom(t, w.owner, otherCookie, w.owner.name);
      const res = await callback(otherSession, started.callbackQuery()).expect(
        302,
      );
      expect(landing(res.headers.location as string).code).toBe(
        'INVALID_STATE',
      );
      expect(await sources()).toHaveLength(0);
      expect(await credentials()).toHaveLength(0);
    });

    it('sin sesión iniciada', async () => {
      const w = await world();
      const started = await startConnect(w.owner, mock, w.supplierId, SHOP);
      const qs = new URLSearchParams(started.callbackQuery()).toString();
      await t.http().get(`/integrations/shopify/callback?${qs}`).expect(401);
      expect(await sources()).toHaveLength(0);
    });

    it('Shopify rechaza el canje del código', async () => {
      const w = await world();
      const started = await startConnect(w.owner, mock, w.supplierId, SHOP);
      const query = started.callbackQuery();
      mock.shop(SHOP).codes.clear();
      const res = await callback(w.owner, query).expect(302);
      expect(landing(res.headers.location as string).code).toBe(
        'EXCHANGE_FAILED',
      );
      expect(await sources()).toHaveLength(0);
      expect(await credentials()).toHaveLength(0);
    });

    it('un dominio que no es myshopify.com ni siquiera inicia el flujo', async () => {
      const w = await world();
      for (const shop of [
        'tienda.example.com',
        `${SHOP}.attacker.example`,
        'http://tienda-alfa.myshopify.com',
        'tienda-alfa.myshopify.com:8443',
        '',
      ]) {
        const res = await w.owner.req(
          'post',
          `/suppliers/${w.supplierId}/integrations/shopify/connect`,
          { shop },
        );
        expect(res.status, shop).toBe(400);
      }
      expect(await t.prisma.shopifyOAuthState.count()).toBe(0);
      expect(egress.calls).toHaveLength(0);
    });
  });

  it('Permisos: un VIEWER no puede conectar una tienda', async () => {
    const w = await world();
    const res = await w.viewer
      .req('post', `/suppliers/${w.supplierId}/integrations/shopify/connect`, {
        shop: SHOP,
      })
      .expect(403);
    expect(res.body.code).toBe('SUPPLIER_PERMISSION_DENIED');
    expect(await t.prisma.shopifyOAuthState.count()).toBe(0);
  });

  it('Permisos: sin suscripción vigente no se puede conectar', async () => {
    const w = await world({ subscribed: false });
    const res = await w.owner
      .req('post', `/suppliers/${w.supplierId}/integrations/shopify/connect`, {
        shop: SHOP,
      })
      .expect(403);
    expect(res.body.code).toBe('SUBSCRIPTION_REQUIRED');
  });

  it('Permisos: una cuenta PROFESSIONAL y un proveedor ajeno no pueden conectar', async () => {
    const w = await world();
    const other = await supplierUser(t, 'Dueño de Beta');
    await createSupplier(t, other, { name: 'Proveedor Beta SpA' });
    const res = await other
      .req('post', `/suppliers/${w.supplierId}/integrations/shopify/connect`, {
        shop: SHOP,
      })
      .expect(404);
    expect(res.body.code).toBeUndefined();
  });

  it('Permisos: el rol y la suscripción se vuelven a verificar en el callback', async () => {
    const w = await world();
    // Pierde la suscripción entre el inicio y el callback.
    let started = await startConnect(w.owner, mock, w.supplierId, SHOP);
    await t.prisma.subscriptionPeriod.updateMany({
      data: { endsAt: new Date(Date.now() - DAY_MS) },
    });
    let res = await callback(w.owner, started.callbackQuery()).expect(302);
    expect(landing(res.headers.location as string).code).toBe('NOT_ALLOWED');
    expect(await sources()).toHaveLength(0);
    expect(await credentials()).toHaveLength(0);
    // Pierde el rol entre el inicio y el callback.
    await t.prisma.subscriptionPeriod.updateMany({
      data: { endsAt: new Date(Date.now() + 100 * DAY_MS) },
    });
    started = await startConnect(w.manager, mock, w.supplierId, SHOP);
    await t.prisma.supplierMembership.updateMany({
      where: { userId: w.manager.userId },
      data: { role: 'VIEWER' },
    });
    res = await callback(w.manager, started.callbackQuery()).expect(302);
    expect(landing(res.headers.location as string).code).toBe('NOT_ALLOWED');
    expect(await sources()).toHaveLength(0);
    expect(await credentials()).toHaveLength(0);
  });

  it('Permisos: sin la aplicación de Shopify configurada no se puede conectar', async () => {
    const w = await world({ app: false });
    const res = await w.owner
      .req('post', `/suppliers/${w.supplierId}/integrations/shopify/connect`, {
        shop: SHOP,
      })
      .expect(409);
    expect(res.body.code).toBe('APP_NOT_CONFIGURED');
  });

  it('Permisos: una tienda conectada a otro proveedor no se puede conectar', async () => {
    const w = await world();
    await connectShop(t, w.owner, mock, w.supplierId, SHOP);
    const otherOwner = await supplierUser(t, 'Dueño de Beta');
    const beta = await createSupplier(t, otherOwner, {
      name: 'Proveedor Beta SpA',
    });
    await registerShopifyApp(w.admin, beta.supplierId, {
      clientId: 'beta-client',
      clientSecret: 'beta-secret-0123456789',
    });
    const res = await otherOwner
      .req(
        'post',
        `/suppliers/${beta.supplierId}/integrations/shopify/connect`,
        { shop: SHOP },
      )
      .expect(409);
    expect(res.body.code).toBe('SHOP_ALREADY_CONNECTED');
  });

  it('Permisos: desconectar sigue funcionando sin suscripción vigente', async () => {
    const w = await world();
    const { sourceId } = await connectShop(
      t,
      w.owner,
      mock,
      w.supplierId,
      SHOP,
    );
    await t.prisma.subscriptionPeriod.updateMany({
      data: { endsAt: new Date(Date.now() - DAY_MS) },
    });
    // Sin suscripción no se conecta, pero sí se desconecta (decisión HU-041).
    await w.owner
      .req('post', `/suppliers/${w.supplierId}/integrations/shopify/connect`, {
        shop: SHOP,
      })
      .expect(403);
    await w.viewer
      .req('post', `/suppliers/${w.supplierId}/sources/${sourceId}/disconnect`)
      .expect(403);
    const res = await w.manager
      .req('post', `/suppliers/${w.supplierId}/sources/${sourceId}/disconnect`)
      .expect(200);
    expect(res.body).toMatchObject({
      credentialsDeleted: true,
      source: { status: 'REVOKED' },
      revocation: { instructionsKey: 'REVOKE_SHOPIFY_APP' },
    });
    expect(await credentials()).toHaveLength(0);
    const source = await t.prisma.source.findUniqueOrThrow({
      where: { id: sourceId },
    });
    expect(source.status).toBe('REVOKED');
  });

  it('Aplicación de Shopify del proveedor: solo PLATFORM_ADMIN, el secreto nunca se devuelve', async () => {
    const w = await world({ app: false });
    const body = { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET };
    const path = `/platform/suppliers/${w.supplierId}/shopify-app`;
    // Un OWNER del proveedor no la puede registrar ni leer: 404 como si no existiera.
    await w.owner.req('put', path, body).expect(404);
    await w.owner.req('get', path).expect(404);
    const saved = await w.admin.req('put', path, body).expect(200);
    expect(saved.body).toEqual({
      app: {
        configured: true,
        clientId: CLIENT_ID,
        updatedAt: expect.any(String),
      },
    });
    const read = await w.admin.req('get', path).expect(200);
    expect(JSON.stringify(read.body)).not.toContain(CLIENT_SECRET);
    // En la base solo hay texto cifrado, ligado a su fila.
    const row = await t.prisma.shopifyApp.findUniqueOrThrow({
      where: { supplierId: w.supplierId },
    });
    expect(row.clientSecretCiphertext).not.toContain(CLIENT_SECRET);
    expect(row.clientSecretCiphertext.startsWith('k1.')).toBe(true);
    expect(
      (await t.app.get(ShopifyCredentialService).getApp(w.supplierId))
        ?.clientSecret,
    ).toBe(CLIENT_SECRET);
    // Un proveedor inexistente no existe.
    await w.admin
      .req(
        'put',
        '/platform/suppliers/00000000-0000-4000-8000-000000000000/shopify-app',
        body,
      )
      .expect(404);
    await w.admin
      .req('put', path, { clientId: '', clientSecret: 'x' })
      .expect(400);
  });
});
