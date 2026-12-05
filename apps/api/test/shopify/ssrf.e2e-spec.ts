import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createEgressClient,
  type EgressClient,
  type EgressRequest,
} from '@dentsupply/egress';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import { MockShopify } from '../support/mock-shopify.js';
import {
  CLIENT_ID,
  CLIENT_SECRET,
  callback,
  registerShopifyApp,
  startConnect,
} from '../support/shopify.js';
import {
  createSupplier,
  platformAdmin,
  supplierUser,
} from '../support/suppliers.js';

// HU-031 SSRF: the token exchange is the only call the connect flow makes to
// the merchant's host. A shop whose DNS points inside the network, or whose
// token endpoint redirects there, must be refused by the REAL egress guard
// without any request reaching the internal target, and nothing about the
// internal address may reach the response or the audit trail.

const PRIVATE_SHOP = 'dns-privado.myshopify.com';
const REDIRECT_SHOP = 'redirige.myshopify.com';
const INTERNAL = /10\.0\.0\.5|127\.0\.0\.1|169\.254|192\.168|\[::1\]/;

let t: TestApp;
let mock: MockShopify;
let redirector: Server;
let internal: Server;
const internalHits: string[] = [];
const redirectorHits: string[] = [];
let calls: EgressRequest[] = [];

const listen = (server: Server) =>
  new Promise<number>((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve((server.address() as AddressInfo).port),
    ),
  );

beforeAll(async () => {
  mock = new MockShopify();
  await mock.start();
  // The "internal network": a loopback server that records any visit.
  internal = createServer((req, res) => {
    internalHits.push(req.url ?? '');
    res.writeHead(200).end('internal secret');
  });
  const internalPort = await listen(internal);
  // The shop's token endpoint, which redirects to the internal server.
  redirector = createServer((req, res) => {
    redirectorHits.push(req.url ?? '');
    res
      .writeHead(302, {
        location: `http://127.0.0.1:${internalPort}/latest/meta-data/`,
      })
      .end();
  });
  const redirectorPort = await listen(redirector);
  const redirectorHost = `127.0.0.1:${redirectorPort}`;
  const inner = createEgressClient({
    userAgent: 'DentSupplyBot/1.0 (+http://localhost:3000/bot)',
    // Only the redirecting shop is allow-listed (test-only); the internal
    // server is not, exactly like a private address in production.
    env: { NODE_ENV: 'test', EGRESS_TEST_ALLOW_HOSTS: redirectorHost },
    resolver: (hostname) =>
      hostname === PRIVATE_SHOP
        ? Promise.resolve([{ address: '10.0.0.5', family: 4 }])
        : Promise.reject(new Error(`no DNS for ${hostname}`)),
  });
  const egress: EgressClient = {
    request: (req) => {
      calls.push(req);
      const url = new URL(req.url);
      if (url.hostname !== REDIRECT_SHOP) return inner.request(req);
      return inner.request({
        ...req,
        url: `http://${redirectorHost}${url.pathname}${url.search}`,
      });
    },
  };
  t = await createTestApp({}, { shopifyEgress: egress });
});
afterAll(async () => {
  await t.close();
  await mock.stop();
  await new Promise((resolve) => redirector.close(resolve));
  await new Promise((resolve) => internal.close(resolve));
});
beforeEach(async () => {
  await resetDatabase(t.prisma);
  mock.shops.clear();
  internalHits.length = 0;
  redirectorHits.length = 0;
  calls = [];
});

async function connectAgainst(shop: string) {
  const owner = await supplierUser(t, 'Dueña de Alfa');
  const admin = await platformAdmin(t);
  const { supplierId } = await createSupplier(t, owner, { subscribed: true });
  await registerShopifyApp(admin, supplierId);
  mock.addShop(shop, { clientId: CLIENT_ID, clientSecret: CLIENT_SECRET });
  const started = await startConnect(owner, mock, supplierId, shop);
  const res = await callback(owner, started.callbackQuery()).expect(302);
  return res.headers.location as string;
}

async function expectSafeFailure(location: string) {
  const landing = new URL(location);
  expect(landing.searchParams.get('shopify')).toBe('error');
  expect(landing.searchParams.get('code')).toBe('EXCHANGE_FAILED');
  expect(location).not.toMatch(INTERNAL);
  expect(await t.prisma.source.count({ where: { kind: 'SHOPIFY' } })).toBe(0);
  expect(await t.prisma.sourceCredential.count()).toBe(0);
  const events = await t.prisma.auditEvent.findMany();
  expect(JSON.stringify(events)).not.toMatch(INTERNAL);
  // The code, the secret and the internal body never travel back.
  expect(location).not.toContain('internal secret');
  expect(JSON.stringify(events)).not.toContain(CLIENT_SECRET);
}

describe('HU-031 Shopify: protección SSRF', () => {
  it('un dominio de la tienda que resuelve a una IP privada se bloquea sin conectar', async () => {
    const location = await connectAgainst(PRIVATE_SHOP);
    await expectSafeFailure(location);
    // The guard saw the exchange and refused it before any connection.
    expect(calls.map((c) => new URL(c.url).hostname)).toEqual([PRIVATE_SHOP]);
    expect(internalHits).toEqual([]);
    expect(redirectorHits).toEqual([]);
  });

  it('un canje de código que redirige a la red interna no se sigue', async () => {
    const location = await connectAgainst(REDIRECT_SHOP);
    await expectSafeFailure(location);
    // Only the first hop was requested; the internal target never was.
    expect(redirectorHits).toHaveLength(1);
    expect(internalHits).toEqual([]);
  });
});
