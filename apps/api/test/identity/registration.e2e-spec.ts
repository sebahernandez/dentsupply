import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  STRONG_PASSWORD,
  createTestApp,
  registrationBody,
  resetDatabase,
  uniqueEmail,
  type TestApp,
} from '../support/app.js';
import {
  extractLink,
  extractToken,
} from '../../src/identity/infrastructure/mail/in-memory-mailer.js';

const GENERIC = { message: 'Revisa tu correo para continuar' };

describe('HU-007 Registro local', () => {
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
    t.mailer.failing = false;
  });

  it('GET /auth/providers reports Google as not configured', async () => {
    const res = await t.http().get('/auth/providers').expect(200);
    expect(res.body).toEqual({ google: false });
  });

  it('Registro válido', async () => {
    const body = registrationBody({ email: `  Camila.Rojas@Example.TEST ` });

    const res = await t.http().post('/auth/register').send(body);

    expect(res.status).toBe(202);
    expect(res.body).toEqual(GENERIC);
    const user = await t.prisma.user.findUniqueOrThrow({
      where: { email: 'camila.rojas@example.test' },
      include: { accounts: true },
    });
    expect(user.emailVerified).toBe(false);
    expect(user.specialty).toBe('ORTHODONTICS');
    // The stored display value is the Spanish label (Prisma enum @map).
    const [stored] = await t.prisma.$queryRaw<
      Array<{ specialty: string }>
    >`SELECT specialty::text AS specialty FROM users WHERE id = ${user.id}::uuid`;
    expect(stored?.specialty).toBe('Ortodoncia');
    // The password is only ever stored hashed.
    const credential = user.accounts.find((a) => a.providerId === 'credential');
    expect(credential?.password).toBeTruthy();
    expect(credential?.password).not.toContain(STRONG_PASSWORD);
    // A verification email with a single link to the web app was sent.
    expect(t.mailer.outbox).toHaveLength(1);
    const mail = t.mailer.outbox[0]!;
    expect(mail.to).toBe('camila.rojas@example.test');
    expect(extractLink(mail)).toMatch(
      /^http:\/\/localhost:3000\/verify-email\?token=[\w-]{20,}$/,
    );
  });

  it('Email ya registrado', async () => {
    const original = registrationBody({ name: 'Original Name' });
    const first = await t.http().post('/auth/register').send(original);
    t.mailer.clear();
    const before = await t.prisma.user.findUniqueOrThrow({
      where: { email: original.email },
    });

    const second = await t
      .http()
      .post('/auth/register')
      .send({
        ...registrationBody({
          name: 'Intruder',
          password: 'another long password 1',
        }),
        email: ` ${original.email.toUpperCase()} `,
      });

    expect(second.status).toBe(first.status);
    expect(second.body).toEqual(first.body);
    expect(await t.prisma.user.count()).toBe(1);
    const after = await t.prisma.user.findUniqueOrThrow({
      where: { email: original.email },
      include: { accounts: true },
    });
    expect(after.name).toBe('Original Name');
    expect(after.updatedAt).toEqual(before.updatedAt);
    expect(after.accounts).toHaveLength(1);
    expect(t.mailer.outbox).toHaveLength(0);
  });

  it('Contraseña insegura', async () => {
    const tooShort = await t
      .http()
      .post('/auth/register')
      .send(registrationBody({ password: 'a'.repeat(11) }));
    expect(tooShort.status).toBe(400);
    expect(tooShort.body.code).toBe('VALIDATION_FAILED');
    expect(tooShort.body.fields.password[0]).toMatchObject({
      rule: 'too_small',
      message: expect.stringContaining('al menos 12 caracteres'),
    });

    const tooLong = await t
      .http()
      .post('/auth/register')
      .send(registrationBody({ password: 'a'.repeat(129) }));
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.fields.password[0]).toMatchObject({
      rule: 'too_big',
      message: expect.stringContaining('128'),
    });
    expect(await t.prisma.user.count()).toBe(0);

    // Boundaries are accepted and there are no composition rules.
    await t
      .http()
      .post('/auth/register')
      .send(registrationBody({ password: 'a'.repeat(12) }))
      .expect(202);
    await t
      .http()
      .post('/auth/register')
      .send(registrationBody({ password: 'b'.repeat(128) }))
      .expect(202);
    expect(await t.prisma.user.count()).toBe(2);
  });

  it('Datos incompletos o especialidad inválida', async () => {
    const missing = await t.http().post('/auth/register').send({
      email: uniqueEmail(),
      accountType: 'PROFESSIONAL',
      specialty: 'ORTHODONTICS',
      password: STRONG_PASSWORD,
    });
    expect(missing.status).toBe(400);
    expect(Object.keys(missing.body.fields)).toEqual(['name']);

    const badEmail = await t
      .http()
      .post('/auth/register')
      .send(registrationBody({ email: 'not-an-email' }));
    expect(badEmail.status).toBe(400);
    expect(Object.keys(badEmail.body.fields)).toEqual(['email']);

    const badSpecialty = await t
      .http()
      .post('/auth/register')
      .send(registrationBody({ specialty: 'Cardiología' }));
    expect(badSpecialty.status).toBe(400);
    expect(Object.keys(badSpecialty.body.fields)).toEqual(['specialty']);

    // Everything wrong at once: one error per field.
    const all = await t.http().post('/auth/register').send({});
    expect(Object.keys(all.body.fields).sort()).toEqual([
      'accountType',
      'email',
      'name',
      'password',
    ]);
    expect(await t.prisma.user.count()).toBe(0);
    expect(t.mailer.outbox).toHaveLength(0);
  });

  it('Verificación exitosa', async () => {
    const body = registrationBody();
    await t.http().post('/auth/register').send(body).expect(202);
    const token = extractToken(t.mailer.last(body.email));

    await t.http().post('/auth/verify-email').send({ token }).expect(200);

    const user = await t.prisma.user.findUniqueOrThrow({
      where: { email: body.email },
    });
    expect(user.emailVerified).toBe(true);
    const row = await t.prisma.oneTimeToken.findFirstOrThrow({
      where: { userId: user.id },
    });
    expect(row.consumedAt).not.toBeNull();
    // Only the hash is stored, never the token.
    expect(row.tokenHash).not.toBe(token);
    expect(JSON.stringify(row)).not.toContain(token);
  });

  it('Enlace vencido o ya usado', async () => {
    // Already used.
    const used = registrationBody();
    await t.http().post('/auth/register').send(used).expect(202);
    const usedToken = extractToken(t.mailer.last(used.email));
    await t
      .http()
      .post('/auth/verify-email')
      .send({ token: usedToken })
      .expect(200);
    const reuse = await t
      .http()
      .post('/auth/verify-email')
      .send({ token: usedToken });
    expect(reuse.status).toBe(400);
    expect(reuse.body).toMatchObject({ code: 'INVALID_LINK', canResend: true });

    // Expired (issued more than 24 hours ago): the account does not change.
    const stale = registrationBody();
    await t.http().post('/auth/register').send(stale).expect(202);
    const staleToken = extractToken(t.mailer.last(stale.email));
    const staleUser = await t.prisma.user.findUniqueOrThrow({
      where: { email: stale.email },
    });
    await t.prisma.oneTimeToken.updateMany({
      where: { userId: staleUser.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const expired = await t
      .http()
      .post('/auth/verify-email')
      .send({ token: staleToken });
    expect(expired.status).toBe(400);
    expect(expired.body).toMatchObject({
      code: 'INVALID_LINK',
      canResend: true,
    });
    const unchanged = await t.prisma.user.findUniqueOrThrow({
      where: { id: staleUser.id },
    });
    expect(unchanged.emailVerified).toBe(false);

    // An altered token is just as invalid.
    await t
      .http()
      .post('/auth/verify-email')
      .send({ token: `${staleToken}x` })
      .expect(400);

    // A new link can be requested and works; the old one stays dead.
    t.mailer.clear();
    await t
      .http()
      .post('/auth/resend-verification')
      .send({ email: stale.email })
      .expect(202);
    const fresh = extractToken(t.mailer.last(stale.email));
    expect(fresh).not.toBe(staleToken);
    await t
      .http()
      .post('/auth/verify-email')
      .send({ token: fresh })
      .expect(200);
  });

  it('Verificación: el enlace vence a las 24 horas', async () => {
    const body = registrationBody();
    await t.http().post('/auth/register').send(body).expect(202);
    const row = await t.prisma.oneTimeToken.findFirstOrThrow({
      where: { user: { email: body.email } },
    });
    const ttl = row.expiresAt.getTime() - row.createdAt.getTime();
    expect(Math.abs(ttl - 24 * 60 * 60 * 1000)).toBeLessThan(5000);
  });

  it('Acceso sin verificar', async () => {
    const body = registrationBody();
    await t.http().post('/auth/register').send(body).expect(202);

    const res = await t
      .http()
      .post('/auth/login')
      .send({ email: body.email, password: body.password });

    expect(res.status).toBe(403);
    expect(res.body).toMatchObject({
      code: 'EMAIL_NOT_VERIFIED',
      canResendVerification: true,
    });
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(await t.prisma.session.count()).toBe(0);

    // After verifying, the same credentials work.
    await t
      .http()
      .post('/auth/verify-email')
      .send({ token: extractToken(t.mailer.last(body.email)) })
      .expect(200);
    await t
      .http()
      .post('/auth/login')
      .send({ email: body.email, password: body.password })
      .expect(200);
  });

  it('Registros concurrentes', async () => {
    const email = uniqueEmail('race');
    const variants = [
      email,
      email.toUpperCase(),
      ` ${email} `,
      email.replace(/^./, (c) => c.toUpperCase()),
      `\t${email.toUpperCase()}`,
    ];

    const responses = await Promise.all(
      variants.map((variant) =>
        t
          .http()
          .post('/auth/register')
          .send(registrationBody({ email: variant })),
      ),
    );

    for (const res of responses) {
      expect(res.status).toBe(202);
      expect(res.body).toEqual(GENERIC);
    }
    expect(await t.prisma.user.count({ where: { email } })).toBe(1);
    expect(await t.prisma.user.count()).toBe(1);
    expect(await t.prisma.account.count()).toBe(1);
    // Only the registration that created the account sends the email.
    expect(t.mailer.to(email)).toHaveLength(1);
  });

  it('Falla del envío de correo', async () => {
    t.mailer.failing = true;
    const body = registrationBody();

    const res = await t.http().post('/auth/register').send(body);

    // Same response as always, and it never claims an email was sent.
    expect(res.status).toBe(202);
    expect(res.body).toEqual(GENERIC);
    expect(JSON.stringify(res.body).toLowerCase()).not.toMatch(
      /enviad|sent|emailsent/,
    );
    const user = await t.prisma.user.findUniqueOrThrow({
      where: { email: body.email },
    });
    expect(user.emailVerified).toBe(false);
    expect(t.mailer.outbox).toHaveLength(0);
    // The failure is audited (no recipient, no link).
    const failure = await t.prisma.auditEvent.findFirstOrThrow({
      where: { action: 'mail.delivery', result: 'failure' },
    });
    expect(failure.actorUserId).toBe(user.id);
    expect(failure.metadata).toEqual({ template: 'verify-email' });

    // Once the relay is back, the user requests a resend and can verify.
    t.mailer.failing = false;
    await t
      .http()
      .post('/auth/resend-verification')
      .send({ email: body.email })
      .expect(202);
    await t
      .http()
      .post('/auth/verify-email')
      .send({ token: extractToken(t.mailer.last(body.email)) })
      .expect(200);
  });

  it('Auditoría sin secretos', async () => {
    const body = registrationBody();
    await t.http().post('/auth/register').send(body).expect(202);
    const token = extractToken(t.mailer.last(body.email));
    const link = extractLink(t.mailer.last(body.email));
    await t.http().post('/auth/verify-email').send({ token }).expect(200);
    // A duplicate attempt and a failed verification are audited too.
    await t.http().post('/auth/register').send(body).expect(202);
    await t.http().post('/auth/verify-email').send({ token }).expect(400);

    const user = await t.prisma.user.findUniqueOrThrow({
      where: { email: body.email },
    });
    const events = await t.prisma.auditEvent.findMany({
      orderBy: { createdAt: 'asc' },
    });
    const summary = events.map((e) => `${e.action}:${e.result}`);
    expect(summary).toEqual(
      expect.arrayContaining([
        'auth.register:success',
        'auth.email_verification:success',
        'auth.register:duplicate_ignored',
        'auth.email_verification:invalid_link',
      ]),
    );
    const register = events.find(
      (e) => e.action === 'auth.register' && e.result === 'success',
    )!;
    expect(register.actorUserId).toBe(user.id);
    const verify = events.find(
      (e) => e.action === 'auth.email_verification' && e.result === 'success',
    )!;
    expect(verify.actorUserId).toBe(user.id);

    const dump = JSON.stringify(events);
    expect(dump).not.toContain(body.password);
    expect(dump).not.toContain(token);
    expect(dump).not.toContain(link);
    expect(dump.toLowerCase()).not.toContain('password"');
    // The plain email of an anonymous actor is not stored either.
    expect(dump).not.toContain(body.email);
  });
});
