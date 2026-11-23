import { AuthService } from '@thallesp/nestjs-better-auth';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  STRONG_PASSWORD,
  createGoogleOnlyUser,
  createTestApp,
  createVerifiedUser,
  login,
  resetDatabase,
  type TestApp,
} from '../support/app.js';
import { extractToken } from '../../src/identity/infrastructure/mail/in-memory-mailer.js';

const GENERIC = { message: 'Si existe una cuenta, recibirás un correo' };
const NEW_PASSWORD = 'a brand new passphrase 42';

describe('HU-010 Recuperación', () => {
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

  const forgot = (email: string) =>
    t.http().post('/auth/forgot-password').send({ email });
  const reset = (token: string, newPassword: string) =>
    t.http().post('/auth/reset-password').send({ token, newPassword });

  it('Solicitud de recuperación', async () => {
    const user = await createVerifiedUser(t);

    const res = await forgot(user.email);

    expect(res.status).toBe(202);
    expect(res.body).toEqual(GENERIC);
    expect(t.mailer.to(user.email)).toHaveLength(1);
    const mail = t.mailer.last(user.email)!;
    expect(mail.subject).toContain('Restablece');
    const token = extractToken(mail);
    expect(mail.text).toContain(
      `http://localhost:3000/reset-password?token=${token}`,
    );
    // Valid for 1 hour, and the token itself is not stored in plaintext.
    const row = await t.prisma.verification.findFirstOrThrow({
      where: { value: user.userId },
    });
    expect(
      Math.abs(row.expiresAt.getTime() - Date.now() - 3600_000),
    ).toBeLessThan(5000);
    expect(row.identifier).not.toContain(token);
  });

  it('Email sin cuenta', async () => {
    const known = await createVerifiedUser(t);
    t.mailer.clear();
    const knownRes = await forgot(known.email);

    const unknownRes = await forgot('nobody.here@example.test');

    expect(unknownRes.status).toBe(knownRes.status);
    expect(unknownRes.body).toEqual(knownRes.body);
    expect(unknownRes.headers['content-length']).toBe(
      knownRes.headers['content-length'],
    );
    expect(t.mailer.to('nobody.here@example.test')).toHaveLength(0);
    expect(t.mailer.outbox).toHaveLength(1); // only the known account's email
    expect(await t.prisma.verification.count()).toBe(1);
  });

  it('Cuenta creada solo con Google', async () => {
    const known = await createVerifiedUser(t);
    const knownRes = await forgot(known.email);
    t.mailer.clear();
    const google = await createGoogleOnlyUser(t);

    const res = await forgot(google.email);

    expect(res.status).toBe(knownRes.status);
    expect(res.body).toEqual(knownRes.body);
    // The holder is told the account signs in with Google: no reset link.
    expect(t.mailer.to(google.email)).toHaveLength(1);
    const mail = t.mailer.last(google.email)!;
    expect(mail.subject).toContain('Google');
    expect(mail.text).not.toMatch(/reset-password/);
    expect(mail.text).not.toMatch(/token=/);
    expect(
      await t.prisma.verification.count({ where: { value: google.userId } }),
    ).toBe(0);
  });

  it('Restablecimiento exitoso', async () => {
    const user = await createVerifiedUser(t);
    const phone = await login(t, user.email);
    const laptop = await login(t, user.email);
    await forgot(user.email);
    const token = extractToken(t.mailer.last(user.email));
    t.mailer.clear();

    const res = await reset(token, NEW_PASSWORD);

    expect(res.status).toBe(200);
    // Every session of the account is revoked.
    expect(
      await t.prisma.session.count({ where: { userId: user.userId } }),
    ).toBe(0);
    await t.http().get('/me').set('Cookie', phone).expect(401);
    await t.http().get('/me').set('Cookie', laptop).expect(401);
    // The password changed and the link is dead.
    await t
      .http()
      .post('/auth/login')
      .send({ email: user.email, password: user.password })
      .expect(401);
    await login(t, user.email, NEW_PASSWORD);
    const reused = await reset(token, 'yet another passphrase 7');
    expect(reused.status).toBe(400);
    expect(reused.body.code).toBe('INVALID_LINK');
    // The holder is notified of the change.
    const notice = t.mailer.last(user.email)!;
    expect(notice.subject).toContain('cambiada');
    expect(notice.text).not.toContain(NEW_PASSWORD);
    const event = await t.prisma.auditEvent.findFirst({
      where: { action: 'auth.password_reset.complete', result: 'success' },
    });
    expect(event?.actorUserId).toBe(user.userId);
  });

  it('Nueva contraseña inválida', async () => {
    const user = await createVerifiedUser(t);
    await forgot(user.email);
    const token = extractToken(t.mailer.last(user.email));

    const tooShort = await reset(token, 'short');
    expect(tooShort.status).toBe(400);
    expect(tooShort.body.fields.newPassword[0]).toMatchObject({
      rule: 'too_small',
      message: expect.stringContaining('12'),
    });
    const tooLong = await reset(token, 'x'.repeat(129));
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.fields.newPassword[0].rule).toBe('too_big');

    // The password is unchanged and the very same link still works.
    await t
      .http()
      .post('/auth/login')
      .send({ email: user.email, password: user.password })
      .expect(200);
    await reset(token, NEW_PASSWORD).expect(200);
  });

  it('Enlace vencido, usado o alterado', async () => {
    const user = await createVerifiedUser(t);

    // Expired: the link was issued more than an hour ago.
    await forgot(user.email);
    const expiredToken = extractToken(t.mailer.last(user.email));
    await t.prisma.verification.updateMany({
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expired = await reset(expiredToken, NEW_PASSWORD);
    expect(expired.status).toBe(400);
    expect(expired.body).toMatchObject({
      code: 'INVALID_LINK',
      canRequestNew: true,
    });

    // Altered or made up.
    await reset(`${expiredToken}x`, NEW_PASSWORD).expect(400);
    await reset('A'.repeat(24), NEW_PASSWORD).expect(400);

    // Used.
    await forgot(user.email);
    const usedToken = extractToken(t.mailer.last(user.email));
    await reset(usedToken, NEW_PASSWORD).expect(200);
    await reset(usedToken, 'something else entirely 99').expect(400);

    // The password is the one set by the only successful reset.
    await login(t, user.email, NEW_PASSWORD);
    await t
      .http()
      .post('/auth/login')
      .send({ email: user.email, password: 'something else entirely 99' })
      .expect(401);
  });

  it('Solicitudes repetidas', async () => {
    const user = await createVerifiedUser(t);
    await forgot(user.email);
    const first = extractToken(t.mailer.last(user.email));

    await forgot(user.email);
    const second = extractToken(t.mailer.last(user.email));

    expect(second).not.toBe(first);
    expect(
      await t.prisma.verification.count({ where: { value: user.userId } }),
    ).toBe(1);
    const stale = await reset(first, NEW_PASSWORD);
    expect(stale.status).toBe(400);
    expect(stale.body.code).toBe('INVALID_LINK');
    await t
      .http()
      .post('/auth/login')
      .send({ email: user.email, password: NEW_PASSWORD })
      .expect(401); // nothing changed
    await reset(second, NEW_PASSWORD).expect(200);
  });

  it('Solicitudes repetidas: Better Auth no invalida los enlaces anteriores por sí solo', async () => {
    // Evidence for docs/DECISIONS.md (HU-010): calling Better Auth's own
    // request-password-reset twice leaves BOTH tokens usable, which is why
    // the API deletes older verification values before issuing a new one
    // (CredentialsService.issuePasswordLink). If this test starts failing,
    // Better Auth changed and that extra step can be removed.
    const user = await createVerifiedUser(t);
    const auth = t.app.get(AuthService).api;
    await auth.requestPasswordReset({ body: { email: user.email } });
    const first = extractToken(t.mailer.last(user.email));
    await auth.requestPasswordReset({ body: { email: user.email } });
    const second = extractToken(t.mailer.last(user.email));

    expect(
      await t.prisma.verification.count({ where: { value: user.userId } }),
    ).toBe(2);
    await expect(
      auth.resetPassword({ body: { token: first, newPassword: NEW_PASSWORD } }),
    ).resolves.toBeDefined();
    await expect(
      auth.resetPassword({
        body: { token: second, newPassword: STRONG_PASSWORD + '!' },
      }),
    ).resolves.toBeDefined();
  });

  it('Auditoría sin secretos', async () => {
    const user = await createVerifiedUser(t);
    await forgot(user.email);
    const token = extractToken(t.mailer.last(user.email));
    await reset(token, 'short').expect(400);
    await reset(token, NEW_PASSWORD).expect(200);
    await reset(token, NEW_PASSWORD).expect(400);
    await forgot('nobody.here@example.test');

    const events = await t.prisma.auditEvent.findMany();
    const summary = events.map((e) => `${e.action}:${e.result}`);
    expect(summary).toEqual(
      expect.arrayContaining([
        'auth.password_reset.request:success',
        'auth.password_reset.request:unknown_email',
        'auth.password_reset.complete:success',
        'auth.password_reset.complete:invalid_link',
      ]),
    );
    const dump = JSON.stringify(events);
    for (const secret of [
      token,
      NEW_PASSWORD,
      user.password,
      'nobody.here@example.test',
    ]) {
      expect(dump).not.toContain(secret);
    }
  });
});
