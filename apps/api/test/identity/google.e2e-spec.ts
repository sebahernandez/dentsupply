import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  STRONG_PASSWORD,
  WEB_ORIGIN,
  createTestApp,
  createVerifiedUser,
  login,
  registrationBody,
  resetDatabase,
  uniqueEmail,
  type TestApp,
} from '../support/app.js';
import {
  CALLBACK_URL,
  ERROR_URL,
  NEW_USER_URL,
  runGoogleFlow,
  type GoogleResult,
} from '../support/google.js';
import { MockOidcProvider, type IdTokenClaims } from '../support/mock-oidc.js';
import { extractToken } from '../../src/identity/infrastructure/mail/in-memory-mailer.js';

let subCounter = 0;
function googleClaims(
  email: string,
  overrides: Partial<IdTokenClaims> = {},
): IdTokenClaims {
  subCounter += 1;
  return {
    sub: `mock-sub-${Date.now()}-${subCounter}`,
    email,
    email_verified: true,
    name: 'Persona Google',
    ...overrides,
  };
}

const errorOf = (location: string) =>
  new URL(location).searchParams.get('error');

describe('HU-008 Google OIDC (proveedor simulado en el borde HTTP)', () => {
  let t: TestApp;
  const mock = new MockOidcProvider();

  beforeAll(async () => {
    await mock.start();
    t = await createTestApp({
      google: {
        clientId: mock.clientId,
        clientSecret: 'mock-client-secret',
        discoveryUrl: mock.discoveryUrl,
      },
    });
  });
  afterAll(async () => {
    await t.close();
    await mock.stop();
  });
  beforeEach(async () => {
    await resetDatabase(t.prisma);
    t.mailer.clear();
    mock.tokenEndpointStatus = null;
    mock.tokenRequests = 0;
  });

  async function expectNothingCreated() {
    expect(await t.prisma.user.count()).toBe(0);
    expect(await t.prisma.account.count()).toBe(0);
    expect(await t.prisma.session.count()).toBe(0);
  }

  /** Signs in with Google and completes the specialty. */
  async function googleUser(email = uniqueEmail('g')) {
    const claims = googleClaims(email);
    const result = await runGoogleFlow(t, mock, { claims });
    const user = await t.prisma.user.findUniqueOrThrow({ where: { email } });
    await t
      .http()
      .put(`/users/${user.id}/profile`)
      .set('Origin', WEB_ORIGIN)
      .set('Cookie', result.sessionCookie)
      .send({ accountType: 'PROFESSIONAL', specialty: 'GENERAL_DENTISTRY' })
      .expect(200);
    return { claims, result, user, cookie: result.sessionCookie };
  }

  it('GET /auth/providers reports Google as configured', async () => {
    const res = await t.http().get('/auth/providers').expect(200);
    expect(res.body).toEqual({ google: true });
  });

  it('Primer ingreso con Google', async () => {
    const email = uniqueEmail('first');
    const claims = googleClaims(email);

    const result = await runGoogleFlow(t, mock, { claims });

    // Sent to the "new user" page, with a session.
    expect(result.status).toBe(302);
    expect(result.location).toBe(NEW_USER_URL);
    expect(result.sessionCookie).toContain('dentsupply.session_token=');
    const user = await t.prisma.user.findUniqueOrThrow({
      where: { email },
      include: { accounts: true, sessions: true },
    });
    expect(user.emailVerified).toBe(true);
    expect(user.specialty).toBeNull();
    expect(user.accounts).toHaveLength(1);
    expect(user.accounts[0]).toMatchObject({
      providerId: 'google',
      accountId: claims.sub,
    });
    // Provider tokens are never kept: Google is used to authenticate only.
    expect(user.accounts[0]).toMatchObject({
      accessToken: null,
      refreshToken: null,
      idToken: null,
    });
    expect(user.sessions[0]?.authMethod).toBe('google');
    const event = await t.prisma.auditEvent.findFirstOrThrow({
      where: { action: 'auth.register.google' },
    });
    expect(event.actorUserId).toBe(user.id);
    // A sign-up is not mistaken for an explicit account link.
    expect(
      await t.prisma.auditEvent.count({
        where: { action: 'identity.google.link' },
      }),
    ).toBe(0);

    // The profile is incomplete: the account can only finish its profile.
    const me = await t
      .http()
      .get('/me')
      .set('Cookie', result.sessionCookie)
      .expect(200);
    expect(me.body.user).toMatchObject({
      profileComplete: false,
      specialty: null,
      hasPassword: false,
      googleLinked: true,
    });
    const blocked = await t
      .http()
      .post('/me/password/create')
      .set('Origin', WEB_ORIGIN)
      .set('Cookie', result.sessionCookie);
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('PROFILE_INCOMPLETE');
    await t
      .http()
      .get('/sessions')
      .set('Cookie', result.sessionCookie)
      .expect(200);

    // Completing the specialty unlocks the platform.
    await t
      .http()
      .put(`/users/${user.id}/profile`)
      .set('Origin', WEB_ORIGIN)
      .set('Cookie', result.sessionCookie)
      .send({ accountType: 'PROFESSIONAL', specialty: 'IMPLANTOLOGY' })
      .expect(200);
    const unlocked = await t
      .http()
      .post('/me/password/create')
      .set('Origin', WEB_ORIGIN)
      .set('Cookie', result.sessionCookie);
    expect(unlocked.status).toBe(202);
  });

  it('Ingreso recurrente', async () => {
    const email = uniqueEmail('again');
    const claims = googleClaims(email);
    const first = await runGoogleFlow(t, mock, { claims });
    const user = await t.prisma.user.findUniqueOrThrow({ where: { email } });

    const second = await runGoogleFlow(t, mock, { claims });

    // Existing account: goes to the regular callback URL, not the new-user one.
    expect(second.status).toBe(302);
    expect(second.location).toBe(CALLBACK_URL);
    expect(await t.prisma.user.count()).toBe(1);
    expect(await t.prisma.account.count()).toBe(1);
    expect(await t.prisma.session.count({ where: { userId: user.id } })).toBe(
      2,
    );
    const me = await t
      .http()
      .get('/me')
      .set('Cookie', second.sessionCookie)
      .expect(200);
    expect(me.body.user.id).toBe(user.id);
    expect(first.sessionCookie).not.toBe(second.sessionCookie);
  });

  describe('Email de Google coincide con una cuenta local', () => {
    for (const verified of [true, false]) {
      it(`cuenta local ${verified ? 'verificada' : 'sin verificar'}: no hay sesión ni vínculo`, async () => {
        const email = uniqueEmail('local');
        let password = STRONG_PASSWORD;
        if (verified) {
          ({ password } = await createVerifiedUser(t, { email }));
        } else {
          await t
            .http()
            .post('/auth/register')
            .send(registrationBody({ email }))
            .expect(202);
        }
        const local = await t.prisma.user.findUniqueOrThrow({
          where: { email },
          include: { accounts: true },
        });

        const result = await runGoogleFlow(t, mock, {
          claims: googleClaims(email),
        });

        // Sent back to sign in with the current method; no session, no link.
        expect(result.status).toBe(302);
        expect(result.location.startsWith(ERROR_URL)).toBe(true);
        expect(errorOf(result.location)).toBe('account_not_linked');
        expect(result.sessionCookie).not.toContain('session_token');
        expect(await t.prisma.session.count()).toBe(0);
        const after = await t.prisma.user.findUniqueOrThrow({
          where: { id: local.id },
          include: { accounts: true },
        });
        expect(after.accounts).toHaveLength(local.accounts.length);
        expect(after.accounts.map((a) => a.providerId)).toEqual(['credential']);
        // An unverified account is not verified by Google either.
        expect(after.emailVerified).toBe(verified);
        expect(after.updatedAt).toEqual(local.updatedAt);
        expect(await t.prisma.user.count()).toBe(1);
        if (verified) await login(t, email, password); // current method intact
      });
    }
  });

  it('Vinculación explícita', async () => {
    const local = await createVerifiedUser(t);
    const cookie = await login(t, local.email);
    const claims = googleClaims(local.email);

    const result = await runGoogleFlow(t, mock, {
      claims,
      linkWithCookie: cookie,
    });

    expect(result.status).toBe(302);
    expect(result.location.startsWith(WEB_ORIGIN)).toBe(true);
    expect(errorOf(result.location)).toBeNull();
    const accounts = await t.prisma.account.findMany({
      where: { userId: local.userId },
    });
    expect(accounts.map((a) => a.providerId).sort()).toEqual([
      'credential',
      'google',
    ]);
    expect(accounts.find((a) => a.providerId === 'google')?.accountId).toBe(
      claims.sub,
    );
    const event = await t.prisma.auditEvent.findFirstOrThrow({
      where: { action: 'identity.google.link' },
    });
    expect(event).toMatchObject({
      actorUserId: local.userId,
      result: 'success',
    });
    // Google now signs into that same account.
    const signIn = await runGoogleFlow(t, mock, { claims });
    expect(signIn.location).toBe(CALLBACK_URL);
    const me = await t
      .http()
      .get('/me')
      .set('Cookie', signIn.sessionCookie)
      .expect(200);
    expect(me.body.user).toMatchObject({
      id: local.userId,
      googleLinked: true,
      hasPassword: true,
    });
  });

  it('Vinculación explícita: un email de Google distinto no se vincula', async () => {
    const local = await createVerifiedUser(t);
    const cookie = await login(t, local.email);

    const result = await runGoogleFlow(t, mock, {
      claims: googleClaims(uniqueEmail('other')),
      linkWithCookie: cookie,
    });

    expect(errorOf(result.location)).toBe('email_does_not_match');
    expect(
      await t.prisma.account.count({ where: { providerId: 'google' } }),
    ).toBe(0);
    expect(
      await t.prisma.auditEvent.count({
        where: { action: 'identity.google.link' },
      }),
    ).toBe(0);
  });

  it('Vinculación explícita: exige una sesión activa', async () => {
    const res = await t
      .http()
      .post('/me/google/link')
      .set('Origin', WEB_ORIGIN);
    expect(res.status).toBe(401);
  });

  it('Email de Google no verificado', async () => {
    const result = await runGoogleFlow(t, mock, {
      claims: googleClaims(uniqueEmail('unverified'), {
        email_verified: false,
      }),
    });

    expect(result.status).toBe(302);
    expect(result.location.startsWith(ERROR_URL)).toBe(true);
    expect(errorOf(result.location)).not.toBeNull();
    expect(result.sessionCookie).not.toContain('session_token');
    await expectNothingCreated();
    const rejected = await t.prisma.auditEvent.findFirstOrThrow({
      where: { action: 'auth.google.rejected' },
    });
    expect(rejected.metadata).toMatchObject({ reason: 'email_not_verified' });
  });

  describe('Respuesta OIDC inválida', () => {
    const cases: Array<{
      title: string;
      options: (state: string) => Parameters<typeof runGoogleFlow>[2];
    }> = [
      {
        title: 'emisor inválido',
        options: () => ({
          claims: googleClaims(uniqueEmail('iss'), {
            iss: 'https://evil.example',
          }),
        }),
      },
      {
        title: 'audiencia inválida',
        options: () => ({
          claims: googleClaims(uniqueEmail('aud'), {
            aud: 'another-client-id',
          }),
        }),
      },
      {
        title: 'firma inválida',
        options: () => ({
          claims: googleClaims(uniqueEmail('sig')),
          signWithOtherKey: true,
        }),
      },
      {
        title: 'token vencido',
        options: () => {
          const now = Math.floor(Date.now() / 1000);
          return {
            claims: googleClaims(uniqueEmail('exp'), {
              iat: now - 7200,
              exp: now - 3600,
            }),
          };
        },
      },
      {
        title: 'nonce inválido',
        options: () => ({
          claims: googleClaims(uniqueEmail('nonce'), { nonce: 'forged-nonce' }),
        }),
      },
      {
        title: 'nonce ausente',
        options: () => ({
          claims: { ...googleClaims(uniqueEmail('nonce2')), nonce: null },
        }),
      },
      {
        title: 'state inválido',
        options: () => ({
          claims: googleClaims(uniqueEmail('state')),
          state: 'forged-state-value',
        }),
      },
      {
        title: 'state sin la cookie del navegador de origen',
        options: () => ({
          claims: googleClaims(uniqueEmail('cookie')),
          dropStateCookie: true,
        }),
      },
    ];

    for (const { title, options } of cases) {
      it(`${title}: se rechaza sin crear cuenta ni sesión y se audita sin datos del token`, async () => {
        const result: GoogleResult = await runGoogleFlow(t, mock, options(''));

        expect(result.status).toBe(302);
        expect(errorOf(result.location)).not.toBeNull();
        expect(result.sessionCookie).not.toContain('session_token');
        await expectNothingCreated();
        const events = await t.prisma.auditEvent.findMany({
          where: { action: 'auth.google.callback' },
        });
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
          result: 'rejected',
          actorUserId: null,
        });
        // Only the error code is recorded: no tokens, codes or state.
        const dump = JSON.stringify(events);
        expect(dump).not.toContain(result.idToken);
        expect(dump).not.toContain('mock-authorization-code');
        expect(dump).not.toContain('forged-state-value');
        expect(Object.keys(events[0]!.metadata as object)).toEqual(['error']);
      });
    }
  });

  it('Usuario cancela en Google', async () => {
    const result = await runGoogleFlow(t, mock, {
      claims: googleClaims(uniqueEmail('cancel')),
      callbackQuery: {
        error: 'access_denied',
        error_description: 'User denied access',
      },
    });

    expect(result.status).toBe(302);
    expect(result.location.startsWith(ERROR_URL)).toBe(true);
    expect(errorOf(result.location)).toBe('access_denied');
    expect(result.sessionCookie).not.toContain('session_token');
    await expectNothingCreated();
    expect(mock.tokenRequests).toBe(0); // no code exchange was even attempted
    const event = await t.prisma.auditEvent.findFirstOrThrow({
      where: { action: 'auth.google.callback' },
    });
    expect(event.result).toBe('cancelled');
  });

  describe('Google no disponible', () => {
    it('el endpoint de tokens falla: vuelve al ingreso sin cuenta ni sesión', async () => {
      mock.tokenEndpointStatus = 503;

      const result = await runGoogleFlow(t, mock, {
        claims: googleClaims(uniqueEmail('down')),
      });

      expect(result.status).toBe(302);
      expect(result.location.startsWith(ERROR_URL)).toBe(true);
      expect(errorOf(result.location)).toBe('invalid_code');
      await expectNothingCreated();
      // Local sign-in keeps working.
      const local = await createVerifiedUser(t);
      await login(t, local.email);
    });

    it('el proveedor no responde al arrancar: Google no está disponible y el ingreso local sigue', async () => {
      const offline = await createTestApp({
        google: {
          clientId: mock.clientId,
          clientSecret: 'mock-client-secret',
          // Nothing listens on this port.
          discoveryUrl: 'http://127.0.0.1:9/.well-known/openid-configuration',
        },
      });
      try {
        await resetDatabase(offline.prisma);
        const start = await offline
          .http()
          .post('/auth/oauth/sign-in/social')
          .set('Origin', WEB_ORIGIN)
          .send({ provider: 'google', callbackURL: CALLBACK_URL });
        expect(start.status).toBeGreaterThanOrEqual(400);
        expect(start.body.code).toBe('PROVIDER_NOT_FOUND');

        const local = await createVerifiedUser(offline);
        const cookie = await login(offline, local.email);
        const link = await offline
          .http()
          .post('/me/google/link')
          .set('Origin', WEB_ORIGIN)
          .set('Cookie', cookie);
        expect(link.status).toBe(503);
        expect(link.body.code).toBe('GOOGLE_UNAVAILABLE');
      } finally {
        await offline.close();
      }
    });
  });

  it('Rutas de Better Auth no necesarias no están expuestas', async () => {
    for (const [method, path] of [
      ['post', '/auth/oauth/sign-up/email'],
      ['post', '/auth/oauth/sign-in/email'],
      ['get', '/auth/oauth/get-session'],
      ['get', '/auth/oauth/list-sessions'],
      ['post', '/auth/oauth/revoke-sessions'],
      ['post', '/auth/oauth/request-password-reset'],
      ['post', '/auth/oauth/reset-password'],
      ['post', '/auth/oauth/change-email'],
      ['post', '/auth/oauth/update-user'],
      ['get', '/auth/oauth/verify-email'],
      ['post', '/auth/oauth/link-social'],
      ['post', '/auth/oauth/unlink-account'],
      ['get', '/auth/oauth/error'],
    ] as const) {
      const res = await t.http()[method](path).set('Origin', WEB_ORIGIN);
      expect(res.status, `${method} ${path}`).toBe(404);
    }
  });

  describe('HU-011 con cuentas de Google', () => {
    it('Solicitar cambio de email (ingreso con Google reciente, sin contraseña)', async () => {
      const g = await googleUser();
      const newEmail = uniqueEmail('moved');

      const res = await t
        .http()
        .post('/me/email-change')
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', g.cookie)
        .send({ newEmail });

      expect(res.status).toBe(202);
      expect(extractToken(t.mailer.last(newEmail))).toBeTruthy();
      expect(t.mailer.last(g.user.email)?.text).toContain(newEmail);
      const user = await t.prisma.user.findUniqueOrThrow({
        where: { id: g.user.id },
      });
      expect(user.email).toBe(g.user.email); // unchanged until confirmed
    });

    it('Cambio de email sin confirmar identidad (ingreso con Google de hace más de 5 minutos)', async () => {
      const g = await googleUser();
      await t.prisma.session.updateMany({
        where: { userId: g.user.id },
        data: { createdAt: new Date(Date.now() - 6 * 60_000) },
      });

      const res = await t
        .http()
        .post('/me/email-change')
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', g.cookie)
        .send({ newEmail: uniqueEmail('moved') });

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('IDENTITY_CONFIRMATION_FAILED');
      expect(t.mailer.outbox).toHaveLength(0);
      expect(await t.prisma.oneTimeToken.count()).toBe(0);
    });

    it('Crear contraseña en una cuenta creada con Google', async () => {
      const g = await googleUser();

      const res = await t
        .http()
        .post('/me/password/create')
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', g.cookie);

      expect(res.status).toBe(202);
      const mail = t.mailer.last(g.user.email)!;
      expect(mail.subject).toContain('Crea una contraseña');
      const token = extractToken(mail);
      const row = await t.prisma.verification.findFirstOrThrow({
        where: { value: g.user.id },
      });
      expect(
        Math.abs(row.expiresAt.getTime() - Date.now() - 3600_000),
      ).toBeLessThan(5000);

      // The HU-007 policy applies, and a rejected attempt keeps the link usable.
      await t
        .http()
        .post('/auth/reset-password')
        .send({ token, newPassword: 'short' })
        .expect(400);
      await t
        .http()
        .post('/auth/reset-password')
        .send({ token, newPassword: 'my first local password' })
        .expect(200);
      await t
        .http()
        .post('/auth/reset-password')
        .send({ token, newPassword: 'my first local password' })
        .expect(400); // single use
      await login(t, g.user.email, 'my first local password');
      const me = await t.http().get('/me').set('Cookie', g.cookie);
      // Every session was revoked by the password creation.
      expect(me.status).toBe(401);
      // Asking again once a password exists is refused.
      const cookie = await login(t, g.user.email, 'my first local password');
      const again = await t
        .http()
        .post('/me/password/create')
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', cookie);
      expect(again.status).toBe(409);
      expect(again.body.code).toBe('PASSWORD_ALREADY_SET');
    });

    it('Desvincular Google con otro método disponible', async () => {
      const g = await googleUser();
      await t
        .http()
        .post('/me/password/create')
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', g.cookie)
        .expect(202);
      await t
        .http()
        .post('/auth/reset-password')
        .send({
          token: extractToken(t.mailer.last(g.user.email)),
          newPassword: 'my first local password',
        })
        .expect(200);
      const cookie = await login(t, g.user.email, 'my first local password');

      await t
        .http()
        .delete('/me/google')
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', cookie)
        .expect(204);

      expect(
        await t.prisma.account.count({ where: { providerId: 'google' } }),
      ).toBe(0);
      const event = await t.prisma.auditEvent.findFirstOrThrow({
        where: { action: 'identity.google.unlink', result: 'success' },
      });
      expect(event.actorUserId).toBe(g.user.id);
      // The Google identity no longer gives access.
      const signIn = await runGoogleFlow(t, mock, { claims: g.claims });
      expect(errorOf(signIn.location)).toBe('account_not_linked');
      expect(signIn.sessionCookie).not.toContain('session_token');
      // The password keeps working.
      await login(t, g.user.email, 'my first local password');
    });

    it('Desvincular el único método de acceso', async () => {
      const g = await googleUser();

      const res = await t
        .http()
        .delete('/me/google')
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', g.cookie);

      expect(res.status).toBe(409);
      expect(res.body.code).toBe('LAST_LOGIN_METHOD');
      expect(res.body.message).toMatch(/contraseña/);
      expect(
        await t.prisma.account.count({ where: { providerId: 'google' } }),
      ).toBe(1);
      const event = await t.prisma.auditEvent.findFirstOrThrow({
        where: { action: 'identity.google.unlink' },
      });
      expect(event.result).toBe('rejected_last_login_method');
      // Still signed in and Google still works.
      await t.http().get('/me').set('Cookie', g.cookie).expect(200);
    });
  });
});
