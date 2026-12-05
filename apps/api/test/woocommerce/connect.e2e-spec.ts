import { Writable } from 'node:stream';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  WooCommerceCredentialService,
  userBindingOf,
} from '@dentsupply/integrations';
import {
  WEB_ORIGIN,
  createTestApp,
  resetDatabase,
  type TestApp,
} from '../support/app.js';
import { type Actor } from '../support/clinics.js';
import { DAY_MS } from '../support/clock.js';
import {
  MockWooCommerce,
  PRIVATE_DNS_HOST,
  WOO_HOST,
  egressToWoo,
} from '../support/mock-woocommerce.js';
import {
  STORE_URL,
  connectRequest,
  connectStore,
  postCallback,
  startConnect,
  visitReturn,
} from '../support/woocommerce.js';
import {
  addSupplierMember,
  createSupplier,
  supplierUser,
} from '../support/suppliers.js';

const apiLogs: string[] = [];
let t: TestApp;
let mock: MockWooCommerce;
let egress: ReturnType<typeof egressToWoo>;

beforeAll(async () => {
  mock = new MockWooCommerce();
  await mock.start();
  egress = egressToWoo(mock);
  const logStream = new Writable({
    write(chunk: Buffer, _enc, cb) {
      apiLogs.push(chunk.toString());
      cb();
    },
  });
  t = await createTestApp({}, { shopifyEgress: egress, logStream });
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
  apiLogs.length = 0;
});

interface World {
  supplierId: string;
  owner: Actor;
  manager: Actor;
  viewer: Actor;
}

async function world(options: { subscribed?: boolean } = {}): Promise<World> {
  const owner = await supplierUser(t, 'Dueña de Alfa');
  const manager = await supplierUser(t, 'Gestora de Alfa');
  const viewer = await supplierUser(t, 'Lector de Alfa');
  const { supplierId } = await createSupplier(t, owner, {
    subscribed: options.subscribed ?? true,
  });
  await addSupplierMember(t, supplierId, manager, 'MANAGER');
  await addSupplierMember(t, supplierId, viewer, 'VIEWER');
  mock.addStore(WOO_HOST);
  return { supplierId, owner, manager, viewer };
}

const sources = () =>
  t.prisma.source.findMany({ where: { kind: 'WOOCOMMERCE' } });
const credentials = () => t.prisma.sourceCredential.findMany();
const landing = (location: string) => {
  const url = new URL(location);
  return {
    origin: url.origin,
    path: url.pathname,
    woocommerce: url.searchParams.get('woocommerce'),
    code: url.searchParams.get('code'),
    message: url.searchParams.get('message'),
  };
};
const connection = () => t.prisma.wooCommerceConnection.findFirstOrThrow();

/** Nothing was stored: no source, no key, no sync asked. */
async function expectNothingStored(): Promise<void> {
  expect(await sources()).toHaveLength(0);
  expect(await credentials()).toHaveLength(0);
  expect(await t.prisma.syncRequest.count()).toBe(0);
}

describe('HU-032 WooCommerce: conexión', () => {
  it('Conectar una tienda', async () => {
    const w = await world();
    const started = await startConnect(w.owner, mock, w.supplierId);

    // Antes de redirigir se aplicó la política SSRF a la tienda registrada.
    expect(mock.requests[0]).toMatchObject({
      method: 'HEAD',
      path: '/wp-json/',
      authorization: null,
    });
    // Redirige al flujo oficial con solo lectura y NUESTRO token de un uso.
    const authorize = new URL(started.authorizationUrl);
    expect(authorize.origin).toBe(STORE_URL);
    expect(authorize.pathname).toBe('/wc-auth/v1/authorize');
    expect(authorize.searchParams.get('app_name')).toBe('DentSupply');
    expect(authorize.searchParams.get('scope')).toBe('read');
    expect(authorize.searchParams.get('return_url')).toBe(
      `${t.config.authUrl}/integrations/woocommerce/return`,
    );
    expect(authorize.searchParams.get('callback_url')).toBe(
      `${t.config.authUrl}/integrations/woocommerce/callback`,
    );
    expect(started.token).toMatch(/^[0-9a-f]{64}$/);
    expect(started.token).not.toBe(w.owner.userId);
    // El token se guarda solo como hash, ligado al proveedor, usuario y tienda.
    const pending = await connection();
    expect(pending).toMatchObject({
      supplierId: w.supplierId,
      userHash: userBindingOf(w.owner.userId),
      storeOrigin: STORE_URL,
      usedAt: null,
      outcome: null,
    });
    // La tabla nunca guarda el id del usuario junto al proveedor.
    expect(JSON.stringify(pending)).not.toContain(w.owner.userId);
    expect(pending.tokenHash).not.toBe(started.token);
    expect(JSON.stringify(pending)).not.toContain(started.token);
    expect(pending.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(
      15 * 60_000,
    );
    expect(await sources()).toHaveLength(0);

    // WooCommerce envía las claves (sin sesión ni firma): responde 200 rápido.
    const cb = await postCallback(
      t,
      started.approval.callbackUrl,
      started.approval.body,
    ).expect(200);
    expect(cb.body).toEqual({ received: true });
    // Las claves se validaron contra la tienda registrada, con HTTP Basic en la
    // cabecera Authorization y nunca en la URL.
    const validation = mock.rest(/\/wc\/v3\/products$/)[0];
    expect(validation).toMatchObject({
      host: WOO_HOST,
      method: 'GET',
      query: { per_page: '1' },
      basic: {
        key: started.approval.consumerKey,
        secret: started.approval.consumerSecret,
      },
    });
    expect(Object.keys(validation!.query)).not.toContain('consumer_key');
    expect(Object.keys(validation!.query)).not.toContain('consumer_secret');

    // La fuente queda ACTIVE, privada, con el dominio de la tienda.
    const [source] = await sources();
    expect(source).toMatchObject({
      supplierId: w.supplierId,
      status: 'ACTIVE',
      isPrivateIntegration: true,
      domain: WOO_HOST,
      syncPolicy: {
        mode: 'PRIVATE',
        webhooks: false,
        incrementalEveryMinutes: 60,
        fullReconciliationEveryHours: 24,
      },
    });
    // Las claves se guardan cifradas (nunca en claro) y funcionan.
    const [credential] = await credentials();
    expect(credential?.sourceId).toBe(source?.id);
    expect(credential?.ciphertext.startsWith('k1.')).toBe(true);
    expect(credential?.ciphertext).not.toContain(started.approval.consumerKey);
    expect(credential?.ciphertext).not.toContain(
      started.approval.consumerSecret,
    );
    const stored = await t.app
      .get(WooCommerceCredentialService)
      .loadKeys(source!.id);
    expect(stored).toMatchObject({
      origin: STORE_URL,
      consumerKey: started.approval.consumerKey,
      consumerSecret: started.approval.consumerSecret,
      permissions: 'read',
    });
    // Una sincronización completa queda en cola.
    expect(
      (await t.prisma.syncRequest.findMany()).map((r) => [
        r.sourceId,
        r.reason,
        r.enqueuedAt,
      ]),
    ).toEqual([[source!.id, 'WOOCOMMERCE_CONNECTED', null]]);
    // El token quedó usado y el resultado registrado.
    expect(await connection()).toMatchObject({
      outcome: 'CONNECTED',
      sourceId: source!.id,
    });
    expect((await connection()).usedAt).not.toBeNull();
    // Auditoría sin claves.
    const audit = await t.prisma.auditEvent.findFirstOrThrow({
      where: { action: 'supplier.integration.connect', result: 'success' },
    });
    expect(audit.actorUserId).toBe(w.owner.userId);
    expect(JSON.stringify(audit)).not.toContain(started.approval.consumerKey);

    // El navegador vuelve a la web con el resultado.
    const res = await visitReturn(w.owner, started.approval.returnUrl, {
      success: '1',
      user_id: started.token,
    }).expect(302);
    expect(landing(res.headers.location as string)).toEqual({
      origin: WEB_ORIGIN,
      path: '/supplier/integrations',
      woocommerce: 'connected',
      code: null,
      message: null,
    });
  });

  it('Conectar una tienda: un MANAGER también puede, y reconectar reutiliza la fuente', async () => {
    const w = await world();
    const first = await connectStore(t, w.manager, mock, w.supplierId);
    await w.manager
      .req(
        'post',
        `/suppliers/${w.supplierId}/sources/${first.sourceId}/disconnect`,
      )
      .expect(200);
    expect(await credentials()).toHaveLength(0);
    const again = await connectStore(t, w.owner, mock, w.supplierId);
    expect(again.sourceId).toBe(first.sourceId);
    const [source] = await sources();
    expect(source?.status).toBe('ACTIVE');
    expect(await credentials()).toHaveLength(1);
  });

  it('Conectar una tienda: otra tienda ya conectada por otro proveedor se rechaza', async () => {
    const w = await world();
    await connectStore(t, w.owner, mock, w.supplierId);
    const otherOwner = await supplierUser(t, 'Dueño de Beta');
    const other = await createSupplier(t, otherOwner, {
      name: 'Proveedor Beta SpA',
    });
    const res = await connectRequest(
      otherOwner,
      other.supplierId,
      STORE_URL,
    ).expect(409);
    expect(res.body.code).toBe('STORE_ALREADY_CONNECTED');
  });

  describe('Callback no solicitado o manipulado', () => {
    it('Callback no solicitado o manipulado: token inexistente', async () => {
      const w = await world();
      const started = await startConnect(w.owner, mock, w.supplierId);
      await postCallback(t, started.approval.callbackUrl, {
        ...started.approval.body,
        user_id: 'f'.repeat(64),
      }).expect(200);
      await expectNothingStored();
      // No se hizo ninguna petición REST: ni siquiera se probaron las claves.
      expect(mock.rest(/wc\/v3/)).toHaveLength(0);
      expect((await connection()).usedAt).toBeNull();
    });

    it.each([
      ['sin token', undefined],
      ['con un entero (un user_id real)', 42],
      ['con texto libre', 'inventado'],
      ['con un objeto', { a: 1 }],
    ])('Callback no solicitado o manipulado: token %s', async (_n, value) => {
      const w = await world();
      const started = await startConnect(w.owner, mock, w.supplierId);
      await postCallback(t, started.approval.callbackUrl, {
        ...started.approval.body,
        user_id: value,
      }).expect(200);
      await postCallback(t, started.approval.callbackUrl, 'no es json').expect(
        (res) => {
          expect([200, 400]).toContain(res.status);
        },
      );
      await expectNothingStored();
    });

    it('Callback no solicitado o manipulado: token vencido (más de 15 minutos)', async () => {
      const w = await world();
      const started = await startConnect(w.owner, mock, w.supplierId);
      t.clock.advance(15 * 60_000 + 1000);
      // El reloj de la API avanza; la vigencia se mide con él.
      await postCallback(
        t,
        started.approval.callbackUrl,
        started.approval.body,
      ).expect(200);
      await expectNothingStored();
      expect(mock.rest(/wc\/v3/)).toHaveLength(0);
      const res = await visitReturn(w.owner, started.approval.returnUrl, {
        success: '1',
        user_id: started.token,
      }).expect(302);
      // Un token vencido nunca llegó a guardar nada ni a registrar resultado.
      expect(landing(res.headers.location as string).code).toBe('NOT_RECEIVED');
    });

    it('Callback no solicitado o manipulado: justo antes de los 15 minutos todavía vale', async () => {
      const w = await world();
      const started = await startConnect(w.owner, mock, w.supplierId);
      t.clock.advance(14 * 60_000);
      await postCallback(
        t,
        started.approval.callbackUrl,
        started.approval.body,
      ).expect(200);
      expect(await sources()).toHaveLength(1);
    });

    it('Callback no solicitado o manipulado: token ya usado', async () => {
      const w = await world();
      const started = await startConnect(w.owner, mock, w.supplierId);
      await postCallback(
        t,
        started.approval.callbackUrl,
        started.approval.body,
      ).expect(200);
      const [before] = await credentials();
      // Un segundo POST con otras claves (válidas en la tienda) se descarta.
      const second = mock.authorize(WOO_HOST, started.authorizationUrl);
      mock.requests.length = 0;
      await postCallback(t, second.callbackUrl, second.body).expect(200);
      expect(await sources()).toHaveLength(1);
      const after = await credentials();
      expect(after).toHaveLength(1);
      expect(after[0]?.id).toBe(before?.id);
      expect(after[0]?.ciphertext).toBe(before?.ciphertext);
      expect(mock.rest(/wc\/v3/)).toHaveLength(0);
      expect(await t.prisma.syncRequest.count()).toBe(1);
    });

    it('Callback no solicitado o manipulado: doble callback concurrente', async () => {
      const w = await world();
      const started = await startConnect(w.owner, mock, w.supplierId);
      const other = mock.authorize(WOO_HOST, started.authorizationUrl);
      const results = await Promise.all([
        postCallback(t, started.approval.callbackUrl, started.approval.body),
        postCallback(t, other.callbackUrl, other.body),
        postCallback(t, started.approval.callbackUrl, started.approval.body),
        postCallback(t, other.callbackUrl, other.body),
      ]);
      expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200]);
      // Exactamente una conexión: una fuente, una clave y una sincronización.
      expect(await sources()).toHaveLength(1);
      expect(await credentials()).toHaveLength(1);
      expect(await t.prisma.syncRequest.count()).toBe(1);
      expect(
        await t.prisma.auditEvent.count({
          where: { action: 'supplier.integration.connect', result: 'success' },
        }),
      ).toBe(1);
      // Una sola validación contra la tienda (solo el que quemó el token).
      expect(mock.rest(/wc\/v3\/products$/)).toHaveLength(1);
    });

    it('Callback no solicitado o manipulado: claves que no funcionan contra la tienda registrada', async () => {
      const w = await world();
      const started = await startConnect(w.owner, mock, w.supplierId);
      await postCallback(t, started.approval.callbackUrl, {
        ...started.approval.body,
        consumer_key: `ck_${'a'.repeat(40)}`,
        consumer_secret: `cs_${'b'.repeat(40)}`,
      }).expect(200);
      await expectNothingStored();
      expect(await connection()).toMatchObject({ outcome: 'KEYS_REJECTED' });
      const res = await visitReturn(w.owner, started.approval.returnUrl, {
        success: '1',
        user_id: started.token,
      }).expect(302);
      expect(landing(res.headers.location as string)).toMatchObject({
        woocommerce: 'error',
        code: 'KEYS_REJECTED',
      });
    });

    it('Callback no solicitado o manipulado: claves revocadas o válidas de otra tienda', async () => {
      const w = await world();
      mock.addStore('otra.woo.test');
      const started = await startConnect(w.owner, mock, w.supplierId);
      // Claves legítimas, pero de OTRA tienda: la registrada no las conoce.
      const foreign = mock.authorize('otra.woo.test', started.authorizationUrl);
      await postCallback(t, started.approval.callbackUrl, {
        ...foreign.body,
        user_id: started.token,
      }).expect(200);
      await expectNothingStored();
      // Nunca se llamó a la otra tienda con esas claves.
      expect(mock.requests.filter((r) => r.host === 'otra.woo.test')).toEqual(
        [],
      );
    });

    it('Callback no solicitado o manipulado: formato de claves inesperado', async () => {
      const w = await world();
      const started = await startConnect(w.owner, mock, w.supplierId);
      await postCallback(t, started.approval.callbackUrl, {
        ...started.approval.body,
        consumer_key: 'no-es-una-clave',
      }).expect(200);
      await expectNothingStored();
      expect(mock.rest(/wc\/v3/)).toHaveLength(0);
    });

    it('Callback no solicitado o manipulado: una URL en el payload se ignora', async () => {
      const w = await world();
      mock.addStore('atacante.woo.test');
      const started = await startConnect(w.owner, mock, w.supplierId);
      await postCallback(t, started.approval.callbackUrl, {
        ...started.approval.body,
        store_url: 'https://atacante.woo.test',
        site_url: 'https://atacante.woo.test',
        origin: 'https://atacante.woo.test',
        callback_url: 'https://atacante.woo.test/robar',
        return_url: 'https://atacante.woo.test',
      }).expect(200);
      // Solo se habló con la tienda registrada al iniciar el flujo.
      expect(
        mock.requests.filter((r) => r.host === 'atacante.woo.test'),
      ).toEqual([]);
      expect(mock.rest(/wc\/v3\/products$/)[0]?.host).toBe(WOO_HOST);
      const [source] = await sources();
      expect(source?.domain).toBe(WOO_HOST);
      const keys = await t.app
        .get(WooCommerceCredentialService)
        .loadKeys(source!.id);
      expect(keys?.origin).toBe(STORE_URL);
    });

    it('Callback no solicitado o manipulado: se vuelve a verificar el rol y la suscripción', async () => {
      const w = await world();
      const started = await startConnect(w.owner, mock, w.supplierId);
      await t.prisma.subscriptionPeriod.updateMany({
        data: { endsAt: new Date(Date.now() - DAY_MS) },
      });
      await postCallback(
        t,
        started.approval.callbackUrl,
        started.approval.body,
      ).expect(200);
      await expectNothingStored();
      expect(await connection()).toMatchObject({ outcome: 'NOT_ALLOWED' });
      expect(mock.rest(/wc\/v3/)).toHaveLength(0);
    });

    it('Callback no solicitado o manipulado: el resultado solo lo ve quien inició el flujo', async () => {
      const w = await world();
      const started = await startConnect(w.owner, mock, w.supplierId);
      await postCallback(
        t,
        started.approval.callbackUrl,
        started.approval.body,
      ).expect(200);
      const query = { success: '1', user_id: started.token };
      // Otro usuario (aunque sea del mismo proveedor) no aprende nada.
      const res = await visitReturn(
        w.manager,
        started.approval.returnUrl,
        query,
      ).expect(302);
      expect(landing(res.headers.location as string)).toMatchObject({
        woocommerce: 'error',
        code: 'UNKNOWN_TOKEN',
      });
      // Otra sesión del mismo usuario tampoco.
      const otherSession = await t.http().post('/auth/login').send({
        email: w.owner.email,
        password: w.owner.password,
      });
      const cookie = (otherSession.headers['set-cookie'] as unknown as string[])
        .map((c) => c.split(';')[0])
        .join('; ');
      const url = new URL(started.approval.returnUrl);
      const qs = new URLSearchParams(query).toString();
      const second = await t
        .http()
        .get(`${url.pathname}?${qs}`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', cookie)
        .expect(302);
      expect(landing(second.headers.location as string).code).toBe(
        'UNKNOWN_TOKEN',
      );
      // Sin sesión: 401.
      await t.http().get(`${url.pathname}?${qs}`).expect(401);
    });

    it('Callback no solicitado o manipulado: si el dueño rechaza la autorización el token se quema', async () => {
      const w = await world();
      const started = await startConnect(w.owner, mock, w.supplierId);
      const res = await visitReturn(w.owner, started.approval.returnUrl, {
        success: '0',
        user_id: started.token,
      }).expect(302);
      expect(landing(res.headers.location as string).code).toBe('DENIED');
      // Un callback posterior con ese token se descarta.
      await postCallback(
        t,
        started.approval.callbackUrl,
        started.approval.body,
      ).expect(200);
      await expectNothingStored();
    });
  });

  describe('Permiso excesivo', () => {
    it.each([['write'], ['read_write']] as const)(
      'Permiso excesivo: claves con permiso %s se rechazan y no se guardan',
      async (permissions) => {
        const w = await world();
        const started = await startConnect(
          w.owner,
          mock,
          w.supplierId,
          WOO_HOST,
          { permissions },
        );
        await postCallback(
          t,
          started.approval.callbackUrl,
          started.approval.body,
        ).expect(200);
        await expectNothingStored();
        // Ni siquiera se probaron las claves en la tienda.
        expect(mock.rest(/wc\/v3/)).toHaveLength(0);
        expect(await connection()).toMatchObject({
          outcome: 'PERMISSION_EXCESSIVE',
        });
        // Se le pide al proveedor autorizar solo lectura.
        const res = await visitReturn(w.owner, started.approval.returnUrl, {
          success: '1',
          user_id: started.token,
        }).expect(302);
        const info = landing(res.headers.location as string);
        expect(info).toMatchObject({
          woocommerce: 'error',
          code: 'PERMISSION_EXCESSIVE',
        });
        expect(info.message).toContain('solo lectura');
        // La auditoría registra el código, nunca las claves.
        const audit = await t.prisma.auditEvent.findFirstOrThrow({
          where: { action: 'supplier.integration.connect', result: 'failure' },
        });
        expect(audit.metadata).toMatchObject({ code: 'PERMISSION_EXCESSIVE' });
        expect(JSON.stringify(audit)).not.toContain(
          started.approval.consumerKey,
        );
      },
    );
  });

  describe('Protección SSRF', () => {
    /** Neither the response nor the audit trail reveal an internal address. */
    const INTERNAL = /10\.0\.0\.5|127\.0\.0\.1|169\.254|192\.168|\[::1\]/;
    const expectNoInternalDetail = async (body: unknown) => {
      expect(JSON.stringify(body)).not.toMatch(INTERNAL);
      const events = await t.prisma.auditEvent.findMany();
      expect(JSON.stringify(events)).not.toMatch(INTERNAL);
    };

    const expectRejected = async (storeUrl: string) => {
      const w = await world();
      const res = await connectRequest(w.owner, w.supplierId, storeUrl).expect(
        400,
      );
      expect(res.body.code).toBe('INVALID_STORE_URL');
      expect(res.body.message).toContain('no es válida');
      expect(await t.prisma.wooCommerceConnection.count()).toBe(0);
      await expectNothingStored();
      expect(res.body.authorizationUrl).toBeUndefined();
      await expectNoInternalDetail(res.body);
      return w;
    };

    it.each([
      ['no es https', `http://${WOO_HOST}`],
      ['no trae esquema', WOO_HOST],
      ['es una IP privada', 'https://10.0.0.5'],
      ['es una IP de loopback', 'https://127.0.0.1'],
      ['es localhost', 'https://localhost'],
      ['es una IP link-local (metadatos)', 'https://169.254.169.254'],
      ['es IPv6 de loopback', 'https://[::1]'],
      ['usa otro puerto', `https://${WOO_HOST}:8443`],
      ['trae credenciales', `https://usuario:clave@${WOO_HOST}`],
      ['trae una ruta', `https://${WOO_HOST}/tienda`],
    ])(
      'Protección SSRF: una URL que %s no se llama y se informa que no es válida',
      async (_name, storeUrl) => {
        await expectRejected(storeUrl);
        // La llamada no se realiza: ni el cliente de salida ni la tienda.
        expect(egress.calls).toHaveLength(0);
        expect(mock.requests).toHaveLength(0);
      },
    );

    it('Protección SSRF: un dominio que resuelve a una IP privada se bloquea', async () => {
      await expectRejected(`https://${PRIVATE_DNS_HOST}`);
      // El cliente de salida lo recibió y lo bloqueó antes de conectar.
      expect(egress.calls).toHaveLength(1);
      expect(mock.requests).toHaveLength(0);
    });

    it('Protección SSRF: una tienda que redirige a una IP privada se bloquea', async () => {
      const w = await world();
      mock.addStore('redirige.woo.test', {
        redirectIndexTo: 'https://10.0.0.5/wp-json/',
      });
      const res = await connectRequest(
        w.owner,
        w.supplierId,
        'https://redirige.woo.test',
      ).expect(400);
      expect(res.body.code).toBe('INVALID_STORE_URL');
      expect(await t.prisma.wooCommerceConnection.count()).toBe(0);
      await expectNoInternalDetail(res.body);
      // Solo se pidió el primer salto; el destino privado nunca se contactó.
      expect(mock.requests.map((r) => r.host)).toEqual(['redirige.woo.test']);
    });

    it('Protección SSRF: una tienda que redirige a otro dominio público se informa', async () => {
      const w = await world();
      mock.addStore('antigua.woo.test', {
        redirectIndexTo: `http://${mock.host}/wp-json/`,
      });
      const res = await connectRequest(
        w.owner,
        w.supplierId,
        'https://antigua.woo.test',
      ).expect(400);
      expect(['STORE_REDIRECTS', 'INVALID_STORE_URL']).toContain(res.body.code);
      expect(await t.prisma.wooCommerceConnection.count()).toBe(0);
    });

    it('Protección SSRF: una tienda que no responde no recibe a la persona', async () => {
      const w = await world();
      const res = await connectRequest(
        w.owner,
        w.supplierId,
        'https://inexistente.nombre-sin-dns.test',
      ).expect(400);
      expect(res.body.code).toBe('STORE_UNREACHABLE');
      expect(await t.prisma.wooCommerceConnection.count()).toBe(0);
    });
  });

  describe('Permisos', () => {
    it('Permisos: un VIEWER no puede conectar una tienda', async () => {
      const w = await world();
      const res = await connectRequest(
        w.viewer,
        w.supplierId,
        STORE_URL,
      ).expect(403);
      expect(res.body.code).toBe('SUPPLIER_PERMISSION_DENIED');
      expect(await t.prisma.wooCommerceConnection.count()).toBe(0);
      expect(mock.requests).toHaveLength(0);
    });

    it('Permisos: sin suscripción vigente no se puede conectar', async () => {
      const w = await world({ subscribed: false });
      const res = await connectRequest(w.owner, w.supplierId, STORE_URL).expect(
        403,
      );
      expect(res.body.code).toBe('SUBSCRIPTION_REQUIRED');
      expect(mock.requests).toHaveLength(0);
    });

    it('Permisos: un proveedor ajeno recibe 404 y sin sesión 401', async () => {
      const w = await world();
      const other = await supplierUser(t, 'Dueño de Beta');
      await createSupplier(t, other, { name: 'Proveedor Beta SpA' });
      await connectRequest(other, w.supplierId, STORE_URL).expect(404);
      await t
        .http()
        .post(`/suppliers/${w.supplierId}/integrations/woocommerce/connect`)
        .send({ storeUrl: STORE_URL })
        .expect(401);
      expect(await t.prisma.wooCommerceConnection.count()).toBe(0);
    });

    it('Permisos: una URL ausente o inválida es un error de validación', async () => {
      const w = await world();
      await w.owner
        .req(
          'post',
          `/suppliers/${w.supplierId}/integrations/woocommerce/connect`,
          {},
        )
        .expect(400);
      await connectRequest(w.owner, w.supplierId, '   ').expect(400);
    });

    it('Permisos: se puede desconectar sin suscripción y se indica cómo revocar la clave', async () => {
      const w = await world();
      const { sourceId } = await connectStore(t, w.owner, mock, w.supplierId);
      t.clock.advance(400 * DAY_MS);
      // Sin suscripción no se conecta, pero sí se desconecta (decisión HU-041).
      await connectRequest(w.owner, w.supplierId, STORE_URL).expect(403);
      await w.viewer
        .req(
          'post',
          `/suppliers/${w.supplierId}/sources/${sourceId}/disconnect`,
        )
        .expect(403);
      const res = await w.manager
        .req(
          'post',
          `/suppliers/${w.supplierId}/sources/${sourceId}/disconnect`,
        )
        .expect(200);
      expect(res.body).toMatchObject({
        credentialsDeleted: true,
        source: { status: 'REVOKED' },
        revocation: { instructionsKey: 'REVOKE_WOOCOMMERCE_KEYS' },
      });
      expect(res.body.revocation.instructions).toContain('API REST');
      expect(res.body.revocation.instructions).toContain('WooCommerce');
      expect(await credentials()).toHaveLength(0);
      const source = await t.prisma.source.findUniqueOrThrow({
        where: { id: sourceId },
      });
      expect(source.status).toBe('REVOKED');
    });
  });

  describe('Credenciales nunca expuestas', () => {
    it('Credenciales nunca expuestas: ni en respuestas, ni en logs, ni en auditoría ni en correos', async () => {
      const w = await world();
      const started = await startConnect(w.owner, mock, w.supplierId);
      const secrets = [
        started.approval.consumerKey,
        started.approval.consumerSecret,
        Buffer.from(
          `${started.approval.consumerKey}:${started.approval.consumerSecret}`,
        ).toString('base64'),
      ];
      const responses: string[] = [];
      const cb = await postCallback(
        t,
        started.approval.callbackUrl,
        started.approval.body,
      );
      responses.push(JSON.stringify([cb.body, cb.headers]));
      const ret = await visitReturn(w.owner, started.approval.returnUrl, {
        success: '1',
        user_id: started.token,
      });
      responses.push(JSON.stringify([ret.headers]));
      // Un callback rechazado también deja logs: con claves inválidas, y con
      // permiso excesivo.
      const bad = mock.authorize(WOO_HOST, started.authorizationUrl, {
        permissions: 'read_write',
      });
      secrets.push(bad.consumerKey, bad.consumerSecret);
      const second = await startConnect(w.owner, mock, w.supplierId, WOO_HOST, {
        permissions: 'read_write',
      });
      secrets.push(second.approval.consumerKey, second.approval.consumerSecret);
      await postCallback(t, second.approval.callbackUrl, second.approval.body);
      // Todo lo que el sistema muestra o guarda de la conexión.
      for (const path of [
        `/suppliers/${w.supplierId}/sources`,
        `/suppliers/${w.supplierId}/overview`,
      ]) {
        responses.push(JSON.stringify((await w.owner.req('get', path)).body));
      }
      const everything = [
        ...responses,
        apiLogs.join(''),
        JSON.stringify(await t.prisma.auditEvent.findMany()),
        JSON.stringify(t.mailer.outbox),
        JSON.stringify(await t.prisma.wooCommerceConnection.findMany()),
        JSON.stringify(await t.prisma.source.findMany()),
      ].join('\n');
      for (const secret of secrets) {
        expect(everything).not.toContain(secret);
      }
      // En la base solo hay texto cifrado.
      expect((await credentials())[0]?.ciphertext.startsWith('k1.')).toBe(true);
    });
  });
});
