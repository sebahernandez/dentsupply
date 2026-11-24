import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { cleanupSearchData } from '@dentsupply/db';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import { signedInUser } from '../support/clinics.js';
import { DAY_MS } from '../support/clock.js';
import { TrustedProxies, hashIp } from '../../src/search/domain/client-ip.js';
import {
  VISITOR_COOKIE_NAME,
  newVisitorId,
  signVisitorId,
} from '../../src/search/domain/visitor-cookie.js';
import { SearchRepository } from '../../src/search/infrastructure/search-repository.js';
import {
  anonSearch,
  freshIp,
  seedWorld,
  visitorCookieOf,
  visitorSetCookie,
} from './support.js';

const VISITOR_SECRET = 'e2e-visitor-cookie-secret-test-only-00';
const IP_SECRET = 'e2e-ip-hash-secret-test-only-0000000';

async function clearAnonymousState(t: TestApp): Promise<void> {
  await t.prisma.$executeRawUnsafe(
    'TRUNCATE TABLE anonymous_visitors, anonymous_ip_searches, pending_searches, search_history_entries CASCADE',
  );
  t.clock.reset();
}

/** A visitor that has already used `used` of its two searches. */
async function visitorWith(
  t: TestApp,
  ip: string,
  used: 0 | 1 | 2,
): Promise<string> {
  const queries = ['resina', 'anestesia'];
  let cookie = '';
  for (let i = 0; i < Math.max(used, 1); i += 1) {
    const res = await anonSearch(t, { query: queries[i] }, { ip, cookie });
    expect(res.status).toBe(200);
    cookie = visitorCookieOf(res) ?? cookie;
  }
  return cookie;
}

describe('HU-001 Prueba anónima', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    await seedWorld(t);
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await clearAnonymousState(t);
    vi.restoreAllMocks();
  });

  it('Primera y segunda búsqueda', async () => {
    const ip = freshIp();
    const first = await anonSearch(t, { query: 'resina' }, { ip });
    expect(first.status).toBe(200);
    expect(first.body.total).toBeGreaterThan(0);
    expect(first.body.quota).toEqual({ limit: 2, remaining: 1 });
    const cookie = visitorCookieOf(first);
    expect(cookie).toMatch(/^dentsupply\.visitor=/);

    const second = await anonSearch(
      t,
      { query: 'anestesia' },
      { ip, cookie: cookie! },
    );
    expect(second.status).toBe(200);
    expect(second.body.quota).toEqual({ limit: 2, remaining: 0 });
    // The cookie is only issued to a new visitor.
    expect(visitorCookieOf(second)).toBeNull();

    const visitor = await t.prisma.anonymousVisitor.findFirstOrThrow();
    expect(visitor.consumedCount).toBe(2);
  });

  it('La cookie de visitante es firmada, HttpOnly, SameSite=Lax y dura un año', async () => {
    const res = await anonSearch(t, { query: 'resina' }, { ip: freshIp() });
    const header = visitorSetCookie(res)!;
    expect(header).toContain('HttpOnly');
    expect(header).toContain('SameSite=Lax');
    expect(header).toContain('Path=/');
    expect(header).toContain(`Max-Age=${365 * 24 * 60 * 60}`);
    // Secure is relaxed only in dev/test over http://localhost.
    expect(header).not.toContain('Secure');
    const value = decodeURIComponent(header.split(';')[0]!.split('=')[1]!);
    const [id, signature] = [value.slice(0, 36), value.slice(37)];
    expect(signature).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(value).toBe(signVisitorId(VISITOR_SECRET, id));
  });

  it('La cookie de visitante lleva Secure fuera de desarrollo y pruebas', async () => {
    const secure = await createTestApp({ secureCookies: true });
    try {
      const res = await anonSearch(
        secure,
        { query: 'resina' },
        { ip: freshIp() },
      );
      expect(visitorSetCookie(res)).toContain('Secure');
    } finally {
      await secure.close();
    }
  });

  it('Tercera búsqueda bloqueada', async () => {
    const ip = freshIp();
    const cookie = await visitorWith(t, ip, 2);
    const spy = vi.spyOn(app(t, SearchRepository), 'findCandidates');
    const third = await anonSearch(t, { query: 'guantes' }, { ip, cookie });
    expect(third.status).toBe(403);
    expect(third.body).toMatchObject({
      code: 'QUOTA_EXHAUSTED',
      signup: true,
      pendingSaved: true,
      quota: { limit: 2, remaining: 0 },
    });
    // The search was not executed and shows no results.
    expect(spy).not.toHaveBeenCalled();
    expect(third.body.results).toBeUndefined();
    const pending = await t.prisma.pendingSearch.findFirstOrThrow();
    expect(pending.queryText).toBe('guantes');
    expect(
      (await t.prisma.anonymousVisitor.findFirstOrThrow()).consumedCount,
    ).toBe(2);
  });

  it('Sin renovación', async () => {
    const ip = freshIp();
    const cookie = await visitorWith(t, ip, 2);
    await t.prisma.anonymousVisitor.updateMany({
      data: { createdAt: new Date(Date.now() - 31 * DAY_MS) },
    });
    t.clock.advance(31 * DAY_MS);
    const later = await anonSearch(t, { query: 'guantes' }, { ip, cookie });
    expect(later.status).toBe(403);
    expect(later.body.code).toBe('QUOTA_EXHAUSTED');
    expect(
      (await t.prisma.anonymousVisitor.findFirstOrThrow()).consumedCount,
    ).toBe(2);
    // Not even a whole year brings it back.
    t.clock.advance(400 * DAY_MS);
    expect(
      (await anonSearch(t, { query: 'algodon' }, { ip, cookie })).status,
    ).toBe(403);
  });

  describe('Qué cuenta como búsqueda válida', () => {
    const consumed = async () =>
      (await t.prisma.anonymousVisitor.findMany()).reduce(
        (sum, v) => sum + v.consumedCount,
        0,
      );

    it.each([['a'], ['  '], ['!!'], [' . '], ['x'.repeat(201)]])(
      'una consulta inválida (%j) se rechaza sin consumir cupo',
      async (query) => {
        const res = await anonSearch(t, { query }, { ip: freshIp() });
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('VALIDATION_FAILED');
        expect(await consumed()).toBe(0);
        expect(await t.prisma.pendingSearch.count()).toBe(0);
      },
    );

    it('una falla del sistema no consume cupo', async () => {
      const ip = freshIp();
      vi.spyOn(
        app(t, SearchRepository),
        'findCandidates',
      ).mockRejectedValueOnce(new Error('boom: connection reset'));
      const failed = await anonSearch(t, { query: 'resina' }, { ip });
      expect(failed.status).toBe(503);
      expect(failed.body.code).toBe('SEARCH_FAILED');
      expect(await consumed()).toBe(0);
      // The same search works afterwards and costs one search, not two.
      const ok = await anonSearch(t, { query: 'resina' }, { ip });
      expect(ok.status).toBe(200);
      expect(ok.body.quota).toEqual({ limit: 2, remaining: 1 });
    });

    it('una búsqueda sin resultados no consume cupo', async () => {
      const res = await anonSearch(t, { query: 'zzzqxwv' }, { ip: freshIp() });
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(0);
      expect(res.body.quota).toEqual({ limit: 2, remaining: 2 });
      expect(await consumed()).toBe(0);
      expect(await t.prisma.anonymousIpSearch.count()).toBe(0);
    });
  });

  it('Repetir o paginar no consume', async () => {
    const ip = freshIp();
    const first = await anonSearch(t, { query: 'resina' }, { ip });
    const cookie = visitorCookieOf(first)!;
    expect(first.body.quota.remaining).toBe(1);
    // Same normalized query, other page, other casing and accents.
    for (const query of ['resina', 'RESÍNA', '  resina  ']) {
      const again = await anonSearch(t, { query, page: 2 }, { ip, cookie });
      expect(again.status).toBe(200);
      expect(again.body.quota.remaining).toBe(1);
    }
    expect(
      (await t.prisma.anonymousVisitor.findFirstOrThrow()).consumedCount,
    ).toBe(1);
    // Once the quota is spent, repeating a paid search still works.
    expect(
      (await anonSearch(t, { query: 'anestesia' }, { ip, cookie })).body.quota
        .remaining,
    ).toBe(0);
    const repeat = await anonSearch(t, { query: 'Resina' }, { ip, cookie });
    expect(repeat.status).toBe(200);
    expect(repeat.body.quota.remaining).toBe(0);
    expect(
      (await t.prisma.anonymousVisitor.findFirstOrThrow()).consumedCount,
    ).toBe(2);
    // Different filters are a different search: blocked.
    const filtered = await anonSearch(
      t,
      { query: 'resina', filters: { brand: 'marca-ejemplo-a' } },
      { ip, cookie },
    );
    expect(filtered.status).toBe(403);
  });

  it('Consumo atómico', async () => {
    const ip = freshIp();
    const cookie = await visitorWith(t, ip, 1);
    const queries = [
      'anestesia',
      'guantes',
      'algodon',
      'nitrilo',
      'rollos',
      'jeringa',
      'flow',
      'carpules',
    ];
    const results = await Promise.all(
      queries.map((query) => anonSearch(t, { query }, { ip, cookie })),
    );
    const ok = results.filter((r) => r.status === 200);
    const blocked = results.filter((r) => r.status === 403);
    expect(ok).toHaveLength(1);
    expect(blocked).toHaveLength(queries.length - 1);
    expect(blocked.every((r) => r.body.code === 'QUOTA_EXHAUSTED')).toBe(true);
    const visitor = await t.prisma.anonymousVisitor.findFirstOrThrow();
    expect(visitor.consumedCount).toBe(2);
    expect(await t.prisma.anonymousSearchFingerprint.count()).toBe(2);
    expect(await t.prisma.anonymousIpSearch.count()).toBe(2);
  });

  it('Consumo atómico del tope por red con varias cookies nuevas a la vez', async () => {
    const ip = freshIp();
    const now = new Date();
    await t.prisma.anonymousIpSearch.createMany({
      data: Array.from({ length: 9 }, () => ({
        ipHash: hashIp(IP_SECRET, ip),
        createdAt: now,
      })),
    });
    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        anonSearch(t, { query: 'resina' }, { ip }),
      ),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 403)).toHaveLength(5);
    expect(await t.prisma.anonymousIpSearch.count()).toBe(10);
  });

  it('Borrar cookies', async () => {
    const ip = freshIp();
    // Ten searches from one network, each with a brand-new visitor.
    for (let i = 0; i < 10; i += 1) {
      const res = await anonSearch(t, { query: 'resina' }, { ip });
      expect(res.status).toBe(200);
    }
    const noCookie = await anonSearch(t, { query: 'resina' }, { ip });
    expect(noCookie.status).toBe(403);
    expect(noCookie.body.code).toBe('QUOTA_EXHAUSTED');

    // A brand-new, correctly signed cookie of a visitor never seen before.
    const fresh = `${VISITOR_COOKIE_NAME}=${signVisitorId(VISITOR_SECRET, newVisitorId())}`;
    const withNewCookie = await anonSearch(
      t,
      { query: 'anestesia' },
      { ip, cookie: fresh },
    );
    expect(withNewCookie.status).toBe(403);
    expect(withNewCookie.body.code).toBe('QUOTA_EXHAUSTED');
    expect(await t.prisma.pendingSearch.count()).toBe(2);

    // Another network is not affected.
    expect(
      (await anonSearch(t, { query: 'resina' }, { ip: freshIp() })).status,
    ).toBe(200);

    // The window rolls: a day later the network may search again.
    t.clock.advance(DAY_MS + 1000);
    expect((await anonSearch(t, { query: 'resina' }, { ip })).status).toBe(200);
  });

  it('Cookie manipulada', async () => {
    const ip = freshIp();
    const cookie = await visitorWith(t, ip, 2);
    const [name, value] = cookie.split('=') as [string, string];
    const tampered = `${name}=${value.slice(0, -2)}${value.endsWith('AA') ? 'BB' : 'AA'}`;
    const res = await anonSearch(
      t,
      { query: 'guantes' },
      { ip, cookie: tampered },
    );
    // Treated as a NEW visitor: it gets its own cookie and its own counter.
    expect(res.status).toBe(200);
    expect(res.body.quota).toEqual({ limit: 2, remaining: 1 });
    const issued = visitorCookieOf(res)!;
    expect(issued).not.toBe(cookie);
    expect(issued).not.toBe(tampered);
    const visitors = await t.prisma.anonymousVisitor.findMany();
    expect(visitors.map((v) => v.consumedCount).sort((a, b) => a - b)).toEqual([
      1, 2,
    ]);
    // ... but it still counts against the network.
    expect(await t.prisma.anonymousIpSearch.count()).toBe(3);
  });

  it('Cookie manipulada, con el tope por red alcanzado, queda bloqueada', async () => {
    const ip = freshIp();
    await t.prisma.anonymousIpSearch.createMany({
      data: Array.from({ length: 10 }, () => ({
        ipHash: hashIp(IP_SECRET, ip),
        createdAt: new Date(),
      })),
    });
    const forged = `${VISITOR_COOKIE_NAME}=${newVisitorId()}.${'A'.repeat(43)}`;
    const res = await anonSearch(
      t,
      { query: 'resina' },
      { ip, cookie: forged },
    );
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('QUOTA_EXHAUSTED');
  });

  it('Usuario autenticado', async () => {
    const actor = await signedInUser(t);
    for (const query of ['resina', 'anestesia', 'guantes', 'algodon']) {
      const res = await actor.req('post', '/search', { query });
      expect(res.status).toBe(200);
      expect(res.body.quota).toBeNull();
    }
    expect(await t.prisma.anonymousVisitor.count()).toBe(0);
    expect(await t.prisma.anonymousIpSearch.count()).toBe(0);
    expect((await actor.req('get', '/search/quota')).body).toEqual({
      quota: null,
    });
  });

  it('IP no almacenada en claro', async () => {
    const ip = '203.0.113.77';
    const res = await anonSearch(t, { query: 'resina' }, { ip });
    expect(res.status).toBe(200);
    const row = await t.prisma.anonymousIpSearch.findFirstOrThrow();
    expect(row.ipHash).toBe(hashIp(IP_SECRET, ip));
    expect(row.ipHash).not.toContain(ip);
    const everything = JSON.stringify([
      await t.prisma.anonymousIpSearch.findMany(),
      await t.prisma.anonymousVisitor.findMany(),
      await t.prisma.anonymousSearchFingerprint.findMany(),
      await t.prisma.pendingSearch.findMany(),
    ]);
    expect(everything).not.toContain(ip);
    expect(everything).not.toContain('203.0.113');
  });

  it('La IP se elimina a los 30 días', async () => {
    const ip = freshIp();
    await anonSearch(t, { query: 'resina' }, { ip });
    expect(await t.prisma.anonymousIpSearch.count()).toBe(1);
    t.clock.advance(29 * DAY_MS);
    expect(
      (await cleanupSearchData(t.prisma, t.clock.now())).ipHashesDeleted,
    ).toBe(0);
    expect(await t.prisma.anonymousIpSearch.count()).toBe(1);
    t.clock.advance(2 * DAY_MS);
    expect(
      (await cleanupSearchData(t.prisma, t.clock.now())).ipHashesDeleted,
    ).toBe(1);
    expect(await t.prisma.anonymousIpSearch.count()).toBe(0);
    // The visitor's counter is NOT touched by the cleanup: no renewal.
    expect(
      (await t.prisma.anonymousVisitor.findFirstOrThrow()).consumedCount,
    ).toBe(1);
  });

  it('GET /search/quota informa el cupo restante sin consumirlo', async () => {
    const ip = freshIp();
    const fresh = await t
      .http()
      .get('/search/quota')
      .set('X-Forwarded-For', ip);
    expect(fresh.body.quota).toEqual({ limit: 2, remaining: 2 });
    const cookie = await visitorWith(t, ip, 1);
    const after = await t
      .http()
      .get('/search/quota')
      .set('Cookie', cookie)
      .set('X-Forwarded-For', ip);
    expect(after.body.quota).toEqual({ limit: 2, remaining: 1 });
  });
});

describe('HU-001 Dirección IP del cliente detrás del proxy', () => {
  let t: TestApp;
  beforeAll(async () => {
    // The test peer (loopback) is NOT a trusted proxy here: whatever the
    // request says in X-Forwarded-For, the address that counts is the socket's.
    t = await createTestApp({}, { search: { trustedProxies: untrusted() } });
    await resetDatabase(t.prisma);
    await seedWorld(t);
  });
  afterAll(async () => {
    await t.close();
  });

  it('Un X-Forwarded-For enviado por el cliente no evita el tope por red', async () => {
    for (let i = 0; i < 10; i += 1) {
      const res = await anonSearch(t, { query: 'resina' }, { ip: freshIp() });
      expect(res.status).toBe(200);
    }
    // 11th search: new cookie, yet another claimed address.
    for (const claimed of [freshIp(), '198.51.100.250', '1.2.3.4, 5.6.7.8']) {
      const blocked = await anonSearch(t, { query: 'resina' }, { ip: claimed });
      expect(blocked.status).toBe(403);
      expect(blocked.body.code).toBe('QUOTA_EXHAUSTED');
    }
    // Every consumed search was keyed by the real socket address.
    const hashes = await t.prisma.anonymousIpSearch.findMany({
      select: { ipHash: true },
    });
    expect(new Set(hashes.map((h) => h.ipHash)).size).toBe(1);
  });
});

function untrusted() {
  return new TrustedProxies(['10.9.9.9']);
}

function app<T>(t: TestApp, token: new (...args: never[]) => T): T {
  return t.app.get(token);
}
