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
import {
  WEB_ORIGIN,
  createTestApp,
  createVerifiedUser,
  login,
  resetDatabase,
  uniqueEmail,
  type TestApp,
} from '../support/app.js';
import {
  googleSignInIncomplete,
  signedInUser,
  withGoogleApp,
} from '../support/clinics.js';
import { DAY_MS } from '../support/clock.js';
import { SearchRepository } from '../../src/search/infrastructure/search-repository.js';
import { anonSearch, freshIp, seedWorld, visitorCookieOf } from './support.js';

/** A browser that spent its two searches and was refused a third. */
async function browserWithPending(
  t: TestApp,
  query = 'guantes de nitrilo',
  filters?: object,
): Promise<{ visitor: string; ip: string }> {
  const ip = freshIp();
  let visitor = '';
  for (const q of ['resina', 'anestesia']) {
    const res = await anonSearch(t, { query: q }, { ip, cookie: visitor });
    expect(res.status).toBe(200);
    visitor = visitorCookieOf(res) ?? visitor;
  }
  const blocked = await anonSearch(
    t,
    { query, filters },
    { ip, cookie: visitor },
  );
  expect(blocked.status).toBe(403);
  expect(blocked.body.pendingSaved).toBe(true);
  return { visitor, ip };
}

/** A request from a signed-in user whose browser also holds a visitor cookie. */
const asUser = (
  t: TestApp,
  method: 'get' | 'post' | 'delete',
  path: string,
  sessionCookie: string,
  visitor?: string,
) =>
  t
    .http()
    [method](path)
    .set('Origin', WEB_ORIGIN)
    .set('Cookie', visitor ? `${sessionCookie}; ${visitor}` : sessionCookie);

describe('HU-002 Continuidad tras registro', () => {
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
    await t.prisma.$executeRawUnsafe(
      'TRUNCATE TABLE anonymous_visitors, anonymous_ip_searches, pending_searches, search_history_entries CASCADE',
    );
    t.clock.reset();
    vi.restoreAllMocks();
  });

  it('Consulta pendiente al agotar el cupo', async () => {
    const before = t.clock.now().getTime();
    const { visitor } = await browserWithPending(t, '  Guantes de nitrilo  ', {
      brand: 'marca-ejemplo-a',
    });
    const row = await t.prisma.pendingSearch.findFirstOrThrow();
    expect(row.queryText).toBe('Guantes de nitrilo');
    expect(row.filters).toEqual({ brand: 'marca-ejemplo-a' });
    // Valid for 24 hours, bound to the visitor cookie.
    expect(row.expiresAt.getTime() - row.createdAt.getTime()).toBe(DAY_MS);
    expect(row.createdAt.getTime()).toBeGreaterThanOrEqual(before);
    const visitorRow = await t.prisma.anonymousVisitor.findUniqueOrThrow({
      where: { id: row.visitorId },
    });
    expect(visitor).toContain(visitorRow.id);
  });

  it('Retomar tras registro y verificación', async () => {
    const { visitor } = await browserWithPending(t);
    // Registers, verifies the email and signs in, all through the public API.
    const user = await createVerifiedUser(t);
    const session = await login(t, user.email, user.password);

    const offer = await asUser(t, 'get', '/search/pending', session, visitor);
    expect(offer.status).toBe(200);
    expect(offer.body.pending).toMatchObject({
      queryText: 'guantes de nitrilo',
    });

    const accepted = await asUser(
      t,
      'post',
      '/search/pending/accept',
      session,
      visitor,
    );
    expect(accepted.status).toBe(200);
    expect(accepted.body.total).toBeGreaterThan(0);
    expect(accepted.body.quota).toBeNull();
    // ... and it is in the user's private history.
    const history = await asUser(t, 'get', '/search/history', session);
    expect(history.body.entries).toHaveLength(1);
    expect(history.body.entries[0]).toMatchObject({
      id: accepted.body.historyEntryId,
      queryText: 'guantes de nitrilo',
    });
    expect(await t.prisma.pendingSearch.count()).toBe(0);
  });

  it('Retomar con Google', async () => {
    await withGoogleApp(async (g, mock) => {
      await seedWorld(g);
      const { visitor } = await browserWithPending(g, 'algodon en rollos');
      const email = uniqueEmail('google');
      const actor = await googleSignInIncomplete(g, mock, email);
      // The specialty comes first: nothing is offered before the profile is complete.
      const early = await asUser(
        g,
        'get',
        '/search/pending',
        actor.cookie,
        visitor,
      );
      expect(early.status).toBe(403);
      expect(early.body.code).toBe('PROFILE_INCOMPLETE');
      expect(await g.prisma.pendingSearch.count()).toBe(1);

      await g
        .http()
        .put(`/users/${actor.userId}/profile`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', actor.cookie)
        .send({ accountType: 'PROFESSIONAL', specialty: 'GENERAL_DENTISTRY' })
        .expect(200);

      const offer = await asUser(
        g,
        'get',
        '/search/pending',
        actor.cookie,
        visitor,
      );
      expect(offer.status).toBe(200);
      expect(offer.body.pending.queryText).toBe('algodon en rollos');
      const accepted = await asUser(
        g,
        'post',
        '/search/pending/accept',
        actor.cookie,
        visitor,
      );
      expect(accepted.status).toBe(200);
      expect(accepted.body.total).toBeGreaterThan(0);
    });
  });

  it('No se ejecuta sola', async () => {
    const { visitor } = await browserWithPending(t);
    const actor = await signedInUser(t);
    const spy = vi.spyOn(t.app.get(SearchRepository), 'findCandidates');
    // Arriving on the platform (and being offered the query) executes nothing.
    await asUser(t, 'get', '/me', actor.cookie, visitor).expect(200);
    const offer = await asUser(
      t,
      'get',
      '/search/pending',
      actor.cookie,
      visitor,
    );
    expect(offer.body.pending.queryText).toBe('guantes de nitrilo');
    expect(spy).not.toHaveBeenCalled();
    expect(await t.prisma.searchHistoryEntry.count()).toBe(0);
    expect(await t.prisma.pendingSearch.count()).toBe(1);

    // The user can discard it.
    const dismissed = await asUser(
      t,
      'delete',
      '/search/pending',
      actor.cookie,
      visitor,
    );
    expect(dismissed.status).toBe(204);
    expect(await t.prisma.pendingSearch.count()).toBe(0);
    expect(spy).not.toHaveBeenCalled();
  });

  it('Solo una consulta pendiente', async () => {
    const { visitor, ip } = await browserWithPending(t, 'primera consulta');
    const second = await anonSearch(
      t,
      { query: 'segunda consulta' },
      { ip, cookie: visitor },
    );
    expect(second.status).toBe(403);
    const rows = await t.prisma.pendingSearch.findMany();
    expect(rows).toHaveLength(1);
    expect(rows[0]?.queryText).toBe('segunda consulta');
  });

  it('Consulta vencida', async () => {
    const { visitor } = await browserWithPending(t);
    const actor = await signedInUser(t);
    t.clock.advance(DAY_MS + 1000);
    const offer = await asUser(
      t,
      'get',
      '/search/pending',
      actor.cookie,
      visitor,
    );
    expect(offer.status).toBe(200);
    expect(offer.body.pending).toBeNull();
    // It no longer exists, and cannot be accepted.
    expect(await t.prisma.pendingSearch.count()).toBe(0);
    const accepted = await asUser(
      t,
      'post',
      '/search/pending/accept',
      actor.cookie,
      visitor,
    );
    expect(accepted.status).toBe(404);
    expect(accepted.body.code).toBe('PENDING_NOT_FOUND');
  });

  it('Una consulta vigente a las 23 horas aún se ofrece', async () => {
    const { visitor } = await browserWithPending(t);
    const actor = await signedInUser(t);
    t.clock.advance(23 * 60 * 60 * 1000);
    const offer = await asUser(
      t,
      'get',
      '/search/pending',
      actor.cookie,
      visitor,
    );
    expect(offer.body.pending).not.toBeNull();
  });

  it('La limpieza elimina las consultas vencidas (24 horas) sin tocar las vigentes', async () => {
    await browserWithPending(t, 'consulta vieja');
    t.clock.advance(23 * 60 * 60 * 1000);
    await browserWithPending(t, 'consulta nueva');
    expect(await t.prisma.pendingSearch.count()).toBe(2);
    expect(
      (await cleanupSearchData(t.prisma, t.clock.now())).pendingDeleted,
    ).toBe(0);
    t.clock.advance(2 * 60 * 60 * 1000);
    const result = await cleanupSearchData(t.prisma, t.clock.now());
    expect(result.pendingDeleted).toBe(1);
    const left = await t.prisma.pendingSearch.findMany();
    expect(left.map((r) => r.queryText)).toEqual(['consulta nueva']);
  });

  it('Uso único', async () => {
    const { visitor } = await browserWithPending(t);
    const first = await signedInUser(t);
    const second = await signedInUser(t);

    const accepted = await asUser(
      t,
      'post',
      '/search/pending/accept',
      first.cookie,
      visitor,
    );
    expect(accepted.status).toBe(200);
    // Another account that authenticates later in the same browser: nothing.
    const offer = await asUser(
      t,
      'get',
      '/search/pending',
      second.cookie,
      visitor,
    );
    expect(offer.body.pending).toBeNull();
    const again = await asUser(
      t,
      'post',
      '/search/pending/accept',
      second.cookie,
      visitor,
    );
    expect(again.status).toBe(404);
    expect(await t.prisma.searchHistoryEntry.count()).toBe(1);
  });

  it('Uso único: una consulta descartada tampoco se ofrece después', async () => {
    const { visitor } = await browserWithPending(t);
    const first = await signedInUser(t);
    const second = await signedInUser(t);
    await asUser(t, 'delete', '/search/pending', first.cookie, visitor).expect(
      204,
    );
    const offer = await asUser(
      t,
      'get',
      '/search/pending',
      second.cookie,
      visitor,
    );
    expect(offer.body.pending).toBeNull();
    expect(
      (
        await asUser(
          t,
          'post',
          '/search/pending/accept',
          second.cookie,
          visitor,
        )
      ).status,
    ).toBe(404);
  });

  it('Uso único: dos aceptaciones simultáneas ejecutan la consulta una sola vez', async () => {
    const { visitor } = await browserWithPending(t);
    const actor = await signedInUser(t);
    const results = await Promise.all(
      [1, 2, 3].map(() =>
        asUser(t, 'post', '/search/pending/accept', actor.cookie, visitor),
      ),
    );
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 404)).toHaveLength(2);
    expect(await t.prisma.searchHistoryEntry.count()).toBe(1);
  });

  it('Si la ejecución falla, la consulta sigue pendiente', async () => {
    const { visitor } = await browserWithPending(t);
    const actor = await signedInUser(t);
    vi.spyOn(
      t.app.get(SearchRepository),
      'findCandidates',
    ).mockRejectedValueOnce(new Error('db down'));
    const failed = await asUser(
      t,
      'post',
      '/search/pending/accept',
      actor.cookie,
      visitor,
    );
    expect(failed.status).toBe(503);
    expect(failed.body.code).toBe('SEARCH_FAILED');
    const retry = await asUser(
      t,
      'post',
      '/search/pending/accept',
      actor.cookie,
      visitor,
    );
    expect(retry.status).toBe(200);
  });

  describe('Sin autenticación confirmada', () => {
    it('un visitante sin sesión no puede ver ni ejecutar la consulta', async () => {
      const { visitor } = await browserWithPending(t);
      const get = await t.http().get('/search/pending').set('Cookie', visitor);
      expect(get.status).toBe(401);
      const accept = await t
        .http()
        .post('/search/pending/accept')
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', visitor);
      expect(accept.status).toBe(401);
      expect(await t.prisma.pendingSearch.count()).toBe(1);
      expect(await t.prisma.searchHistoryEntry.count()).toBe(0);
    });

    it('una cuenta que no verificó su email no puede retomarla', async () => {
      const { visitor } = await browserWithPending(t);
      const user = await createVerifiedUser(t);
      const session = await login(t, user.email, user.password);
      // The account is not verified (state forced: login itself requires it).
      await t.prisma.user.update({
        where: { id: user.userId },
        data: { emailVerified: false },
      });
      for (const [method, path] of [
        ['get', '/search/pending'],
        ['post', '/search/pending/accept'],
        ['delete', '/search/pending'],
      ] as const) {
        const res = await asUser(t, method, path, session, visitor);
        expect(res.status, path).toBe(403);
        expect(res.body.code).toBe('EMAIL_NOT_VERIFIED');
      }
      expect(await t.prisma.pendingSearch.count()).toBe(1);
      expect(await t.prisma.searchHistoryEntry.count()).toBe(0);
    });

    it('iniciar sesión sin verificar el email no es posible', async () => {
      const email = uniqueEmail('sin-verificar');
      await t
        .http()
        .post('/auth/register')
        .send({
          name: 'Dra. Sin Verificar',
          email,
          accountType: 'PROFESSIONAL',
          specialty: 'ORTHODONTICS',
          password: 'correct horse battery staple',
        })
        .expect(202);
      const res = await t
        .http()
        .post('/auth/login')
        .set('Origin', WEB_ORIGIN)
        .send({ email, password: 'correct horse battery staple' });
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.headers['set-cookie']).toBeUndefined();
    });
  });
});
