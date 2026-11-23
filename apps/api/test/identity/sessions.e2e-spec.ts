import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  STRONG_PASSWORD,
  WEB_ORIGIN,
  createTestApp,
  createVerifiedUser,
  login,
  registrationBody,
  resetDatabase,
  type TestApp,
} from '../support/app.js';

const DAY = 24 * 60 * 60 * 1000;
const EVIL_ORIGIN = 'https://evil.example';
const UNAUTHORIZED = { statusCode: 401, message: 'Unauthorized' };

describe('HU-009 Sesiones', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDatabase(t.prisma);
    t.mailer.clear();
  });

  const sessionOf = (userId: string) =>
    t.prisma.session.findFirstOrThrow({ where: { userId } });

  it('Inicio de sesión', async () => {
    const user = await createVerifiedUser(t);

    const res = await t
      .http()
      .post('/auth/login')
      .send({ email: user.email, password: user.password });

    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ id: user.userId, email: user.email });
    const cookies = res.headers['set-cookie'] as unknown as string[];
    const session = cookies.find((c) => c.includes('session_token'))!;
    expect(session).toMatch(/HttpOnly/i);
    expect(session).toMatch(/SameSite=Lax/i);
    expect(session).toMatch(/Max-Age=604800/); // 7 days
    const row = await sessionOf(user.userId);
    expect(row.authMethod).toBe('password');
    // The cookie carries a signed token, never the raw database id.
    expect(session).not.toContain(row.id);
  });

  it('Inicio de sesión: la cookie es Secure fuera de desarrollo local', async () => {
    // Secure is relaxed only for NODE_ENV=development|test over http://localhost
    // (see resolveSecureCookies); any https deployment gets Secure cookies.
    const secure = await createTestApp({
      authUrl: 'https://api.dentsupply.example',
      secureCookies: true,
    });
    try {
      await resetDatabase(secure.prisma);
      const user = await createVerifiedUser(secure);
      const res = await secure
        .http()
        .post('/auth/login')
        .send({ email: user.email, password: user.password })
        .expect(200);
      const cookies = res.headers['set-cookie'] as unknown as string[];
      const session = cookies.find((c) => c.includes('session_token'))!;
      expect(session).toMatch(/^__Secure-dentsupply\.session_token=/);
      expect(session).toMatch(/; Secure/i);
      expect(session).toMatch(/HttpOnly/i);
      expect(session).toMatch(/SameSite=Lax/i);
    } finally {
      await secure.close();
    }
  });

  it('Expiración por inactividad', async () => {
    const user = await createVerifiedUser(t);
    const cookie = await login(t, user.email);
    await t.http().get('/me').set('Cookie', cookie).expect(200);

    // Last renewed 8 days ago: the 7-day idle window has passed.
    await t.prisma.session.updateMany({
      where: { userId: user.userId },
      data: {
        updatedAt: new Date(Date.now() - 8 * DAY),
        expiresAt: new Date(Date.now() - 1 * DAY),
      },
    });

    const res = await t.http().get('/me').set('Cookie', cookie);
    expect(res.status).toBe(401);
    expect(res.body).toEqual(UNAUTHORIZED);
    expect(
      await t.prisma.session.count({ where: { userId: user.userId } }),
    ).toBe(0);
    // Must authenticate again.
    await login(t, user.email);
  });

  it('Renovación por uso', async () => {
    const user = await createVerifiedUser(t);
    const cookie = await login(t, user.email);

    // Used within 24 hours of the last renewal: no renewal.
    const recent = new Date(Date.now() + 6.5 * DAY);
    await t.prisma.session.updateMany({
      where: { userId: user.userId },
      data: { expiresAt: recent },
    });
    const noRefresh = await t
      .http()
      .get('/me')
      .set('Cookie', cookie)
      .expect(200);
    expect((await sessionOf(user.userId)).expiresAt).toEqual(recent);
    expect(noRefresh.headers['set-cookie']).toBeUndefined();

    // Last renewed 2 days ago (expires in 5 days): the request renews it.
    await t.prisma.session.updateMany({
      where: { userId: user.userId },
      data: {
        expiresAt: new Date(Date.now() + 5 * DAY),
        updatedAt: new Date(Date.now() - 2 * DAY),
      },
    });
    const refreshed = await t
      .http()
      .get('/me')
      .set('Cookie', cookie)
      .expect(200);
    const renewed = (await sessionOf(user.userId)).expiresAt.getTime();
    expect(Math.abs(renewed - (Date.now() + 7 * DAY))).toBeLessThan(60_000);
    // The cookie is renewed together with the database session.
    const cookies = refreshed.headers['set-cookie'] as unknown as string[];
    expect(cookies.find((c) => c.includes('session_token'))).toMatch(
      /Max-Age=604800/,
    );
  });

  it('Duración máxima absoluta', async () => {
    const user = await createVerifiedUser(t);
    const cookie = await login(t, user.email);

    // Created 31 days ago but used continuously (always renewed).
    await t.prisma.session.updateMany({
      where: { userId: user.userId },
      data: {
        createdAt: new Date(Date.now() - 31 * DAY),
        updatedAt: new Date(Date.now() - 1000),
        expiresAt: new Date(Date.now() + 7 * DAY),
      },
    });

    const res = await t.http().get('/me').set('Cookie', cookie);
    expect(res.status).toBe(401);
    expect(res.body).toEqual(UNAUTHORIZED);
    // The session is deleted, not merely ignored.
    expect(
      await t.prisma.session.count({ where: { userId: user.userId } }),
    ).toBe(0);
    await login(t, user.email);
  });

  it('Duración máxima absoluta: renovar nunca supera los 30 días desde la creación', async () => {
    const user = await createVerifiedUser(t);
    const cookie = await login(t, user.email);
    const createdAt = new Date(Date.now() - 29.5 * DAY);
    // Due for renewal (renewed 2 days ago): an uncapped renewal would reach
    // day 36.5 since creation.
    await t.prisma.session.updateMany({
      where: { userId: user.userId },
      data: {
        createdAt,
        updatedAt: new Date(Date.now() - 2 * DAY),
        expiresAt: new Date(Date.now() + 5 * DAY),
      },
    });

    await t.http().get('/me').set('Cookie', cookie).expect(200);

    const capped = (await sessionOf(user.userId)).expiresAt.getTime();
    expect(Math.abs(capped - (createdAt.getTime() + 30 * DAY))).toBeLessThan(
      60_000,
    );
    expect(capped).toBeLessThan(Date.now() + 1 * DAY);
  });

  it('Cerrar sesión', async () => {
    const user = await createVerifiedUser(t);
    const cookie = await login(t, user.email);

    const res = await t
      .http()
      .post('/auth/logout')
      .set('Origin', WEB_ORIGIN)
      .set('Cookie', cookie);

    expect(res.status).toBe(200);
    expect(
      await t.prisma.session.count({ where: { userId: user.userId } }),
    ).toBe(0);
    const cleared = (res.headers['set-cookie'] as unknown as string[]).find(
      (c) => c.includes('session_token'),
    )!;
    expect(cleared).toMatch(/Max-Age=0/);
    // The old cookie is dead immediately.
    await t.http().get('/me').set('Cookie', cookie).expect(401);
  });

  it('Ver y revocar sesiones propias', async () => {
    const alice = await createVerifiedUser(t);
    const bob = await createVerifiedUser(t);
    const phone = await login(t, alice.email);
    const laptop = await login(t, alice.email);
    const tablet = await login(t, alice.email);
    const bobCookie = await login(t, bob.email);
    const bobSession = await sessionOf(bob.userId);

    // Lists only the caller's sessions, never their tokens.
    const list = await t
      .http()
      .get('/sessions')
      .set('Cookie', laptop)
      .expect(200);
    expect(list.body.sessions).toHaveLength(3);
    expect(
      list.body.sessions.filter((s: { current: boolean }) => s.current),
    ).toHaveLength(1);
    expect(JSON.stringify(list.body)).not.toContain(bobSession.id);
    for (const s of list.body.sessions) {
      expect(Object.keys(s).sort()).toEqual([
        'createdAt',
        'current',
        'expiresAt',
        'id',
        'ipAddress',
        'lastActiveAt',
        'userAgent',
      ]);
    }
    const aliceTokens = (
      await t.prisma.session.findMany({ where: { userId: alice.userId } })
    ).map((s) => s.token);
    for (const token of aliceTokens) {
      expect(JSON.stringify(list.body)).not.toContain(token);
    }

    // Revokes one specific other session.
    const phoneId = (
      await t.http().get('/sessions').set('Cookie', phone)
    ).body.sessions.find((s: { current: boolean }) => s.current).id;
    await t
      .http()
      .delete(`/sessions/${phoneId}`)
      .set('Origin', WEB_ORIGIN)
      .set('Cookie', laptop)
      .expect(204);
    await t.http().get('/me').set('Cookie', phone).expect(401); // next request
    await t.http().get('/me').set('Cookie', laptop).expect(200);

    // Cannot revoke (or even see) another user's session: 404, untouched.
    const foreign = await t
      .http()
      .delete(`/sessions/${bobSession.id}`)
      .set('Origin', WEB_ORIGIN)
      .set('Cookie', laptop);
    expect(foreign.status).toBe(404);
    const missing = await t
      .http()
      .delete('/sessions/3f1b2a54-62a4-4b5f-9c07-7d3b9f6c2e11')
      .set('Origin', WEB_ORIGIN)
      .set('Cookie', laptop);
    expect(missing.status).toBe(404);
    expect(missing.body).toEqual(foreign.body);
    await t.http().get('/me').set('Cookie', bobCookie).expect(200);

    // Revokes every other session; the current one survives.
    const others = await t
      .http()
      .post('/sessions/revoke-others')
      .set('Origin', WEB_ORIGIN)
      .set('Cookie', laptop)
      .expect(200);
    expect(others.body).toEqual({ revoked: 1 });
    await t.http().get('/me').set('Cookie', tablet).expect(401);
    await t.http().get('/me').set('Cookie', laptop).expect(200);
    await t.http().get('/me').set('Cookie', bobCookie).expect(200);
  });

  it('Solicitud con origen no confiable', async () => {
    const user = await createVerifiedUser(t, { name: 'Original Name' });
    const cookie = await login(t, user.email);
    const url = `/users/${user.userId}/profile`;
    const readName = async () =>
      (await t.prisma.user.findUniqueOrThrow({ where: { id: user.userId } }))
        .name;

    const forged = await t
      .http()
      .put(url)
      .set('Origin', EVIL_ORIGIN)
      .set('Cookie', cookie)
      .send({ name: 'Hacked' });
    expect(forged.status).toBe(403);
    expect(forged.body.code).toBe('UNTRUSTED_ORIGIN');
    expect(await readName()).toBe('Original Name');

    // A cookie-bearing write with no Origin/Referer at all is rejected too.
    await t
      .http()
      .put(url)
      .set('Cookie', cookie)
      .send({ name: 'Hacked' })
      .expect(403);
    await t
      .http()
      .put(url)
      .set('Referer', `${EVIL_ORIGIN}/form`)
      .set('Cookie', cookie)
      .send({ name: 'Hacked' })
      .expect(403);
    await t
      .http()
      .post('/auth/logout')
      .set('Origin', EVIL_ORIGIN)
      .set('Cookie', cookie)
      .expect(403);
    await t.http().get('/me').set('Cookie', cookie).expect(200); // still signed in
    expect(await readName()).toBe('Original Name');

    // Anonymous writes from an untrusted origin never run either.
    await t
      .http()
      .post('/auth/register')
      .set('Origin', EVIL_ORIGIN)
      .send(registrationBody())
      .expect(403);
    expect(await t.prisma.user.count()).toBe(1);

    // The trusted origin works.
    await t
      .http()
      .put(url)
      .set('Origin', WEB_ORIGIN)
      .set('Cookie', cookie)
      .send({ name: 'Renamed' })
      .expect(200);
    expect(await readName()).toBe('Renamed');
  });

  it('Sesión inválida o manipulada', async () => {
    const user = await createVerifiedUser(t);
    const cookie = await login(t, user.email);
    const [name, value] = cookie.split('=') as [string, string];
    const tampered = `${name}=${value.slice(0, -6)}AAAAAA`;
    const revokedCookie = await login(t, user.email);
    await t.prisma.session.deleteMany({
      where: {
        token: decodeURIComponent(revokedCookie.split('=')[1]!).split('.')[0]!,
      },
    });

    const attempts = [
      t.http().get('/me'), // no cookie at all
      t.http().get('/me').set('Cookie', `${name}=not-a-real-session`),
      t.http().get('/me').set('Cookie', tampered),
      t.http().get('/me').set('Cookie', revokedCookie),
    ];
    const responses = await Promise.all(attempts);

    for (const res of responses) {
      expect(res.status).toBe(401);
      // The same body whatever the reason: nothing to tell them apart.
      expect(res.body).toEqual(UNAUTHORIZED);
      expect(res.headers['set-cookie']).toBeUndefined();
    }
    // The genuine session was not affected.
    await t.http().get('/me').set('Cookie', cookie).expect(200);
  });

  it('Sesión inválida o manipulada: contraseña incorrecta no crea sesión', async () => {
    const user = await createVerifiedUser(t);
    const res = await t
      .http()
      .post('/auth/login')
      .send({ email: user.email, password: `${STRONG_PASSWORD}!` });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('INVALID_CREDENTIALS');
    // Unknown email gets exactly the same answer.
    const unknown = await t
      .http()
      .post('/auth/login')
      .send({ email: 'nobody@example.test', password: STRONG_PASSWORD });
    expect(unknown.status).toBe(401);
    expect(unknown.body).toEqual(res.body);
    expect(await t.prisma.session.count()).toBe(0);
  });
});
