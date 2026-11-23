import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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
  extractLink,
  extractToken,
} from '../../src/identity/infrastructure/mail/in-memory-mailer.js';

describe('HU-011 Perfil', () => {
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

  async function signedIn(overrides: { name?: string } = {}) {
    const user = await createVerifiedUser(t, overrides);
    const cookie = await login(t, user.email);
    const put = (body: unknown) =>
      t
        .http()
        .put(`/users/${user.userId}/profile`)
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', cookie)
        .send(body as object);
    const requestChange = (body: unknown) =>
      t
        .http()
        .post('/me/email-change')
        .set('Origin', WEB_ORIGIN)
        .set('Cookie', cookie)
        .send(body as object);
    return { ...user, cookie, put, requestChange };
  }

  it('Editar nombre o especialidad', async () => {
    const me = await signedIn();

    const res = await me.put({
      name: '  Dr. Nuevo Nombre ',
      specialty: 'ENDODONTICS',
    });

    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({
      name: 'Dr. Nuevo Nombre',
      specialty: 'ENDODONTICS',
      specialtyLabel: 'Endodoncia',
      profileComplete: true,
    });
    const row = await t.prisma.user.findUniqueOrThrow({
      where: { id: me.userId },
    });
    expect(row.name).toBe('Dr. Nuevo Nombre');
    expect(row.specialty).toBe('ENDODONTICS');
    const event = await t.prisma.auditEvent.findFirstOrThrow({
      where: { action: 'profile.update' },
    });
    expect(event).toMatchObject({ actorUserId: me.userId, result: 'success' });
    // Field names are audited, never the values.
    expect(event.metadata).toEqual({ fields: ['name', 'specialty'] });

    // A single field can be changed on its own.
    await me.put({ specialty: 'PERIODONTICS' }).expect(200);
    const after = await t.prisma.user.findUniqueOrThrow({
      where: { id: me.userId },
    });
    expect(after.name).toBe('Dr. Nuevo Nombre');
    expect(after.specialty).toBe('PERIODONTICS');
  });

  it('Datos de perfil inválidos', async () => {
    const me = await signedIn({ name: 'Original Name' });

    const emptyName = await me.put({ name: '   ' });
    expect(emptyName.status).toBe(400);
    expect(Object.keys(emptyName.body.fields)).toEqual(['name']);

    const badSpecialty = await me.put({ specialty: 'Cardiología' });
    expect(badSpecialty.status).toBe(400);
    expect(Object.keys(badSpecialty.body.fields)).toEqual(['specialty']);

    const both = await me.put({ name: '', specialty: 'nope' });
    expect(Object.keys(both.body.fields).sort()).toEqual(['name', 'specialty']);
    await me.put({}).expect(400);

    const row = await t.prisma.user.findUniqueOrThrow({
      where: { id: me.userId },
    });
    expect(row.name).toBe('Original Name');
    expect(row.specialty).toBe('ORTHODONTICS');
    expect(
      await t.prisma.auditEvent.count({ where: { action: 'profile.update' } }),
    ).toBe(0);
  });

  it('Solicitar cambio de email', async () => {
    const me = await signedIn();
    const newEmail = uniqueEmail('new');

    const res = await me.requestChange({
      newEmail: `  ${newEmail.toUpperCase()} `,
      currentPassword: me.password,
    });

    expect(res.status).toBe(202);
    // A single-use 24h link goes to the NEW address.
    const confirmation = t.mailer.last(newEmail)!;
    expect(extractLink(confirmation)).toMatch(
      /^http:\/\/localhost:3000\/confirm-email-change\?token=/,
    );
    const row = await t.prisma.oneTimeToken.findFirstOrThrow({
      where: { userId: me.userId, purpose: 'EMAIL_CHANGE' },
    });
    expect(
      Math.abs(
        row.expiresAt.getTime() - row.createdAt.getTime() - 24 * 3600_000,
      ),
    ).toBeLessThan(5000);
    expect(row.newEmail).toBe(newEmail);
    // The current address stays in force and is notified.
    const user = await t.prisma.user.findUniqueOrThrow({
      where: { id: me.userId },
    });
    expect(user.email).toBe(me.email);
    const notice = t.mailer.last(me.email)!;
    expect(notice.text).toContain(newEmail);
    expect(notice.text).not.toMatch(/token=/);
    await login(t, me.email); // old address still signs in
  });

  it('Cambio de email sin confirmar identidad', async () => {
    const me = await signedIn();
    const newEmail = uniqueEmail('new');

    const wrong = await me.requestChange({
      newEmail,
      currentPassword: 'definitely not it',
    });
    expect(wrong.status).toBe(403);
    expect(wrong.body.code).toBe('IDENTITY_CONFIRMATION_FAILED');
    const missing = await me.requestChange({ newEmail });
    expect(missing.status).toBe(403);

    expect(t.mailer.outbox).toHaveLength(0);
    expect(
      await t.prisma.oneTimeToken.count({ where: { purpose: 'EMAIL_CHANGE' } }),
    ).toBe(0);
    const user = await t.prisma.user.findUniqueOrThrow({
      where: { id: me.userId },
    });
    expect(user.email).toBe(me.email);
  });

  it('Confirmar cambio de email', async () => {
    const me = await signedIn();
    const newEmail = uniqueEmail('new');
    await me
      .requestChange({ newEmail, currentPassword: me.password })
      .expect(202);
    const token = extractToken(t.mailer.last(newEmail));
    t.mailer.clear();

    // The link works without being signed in (it is the credential).
    await t.http().post('/email-change/confirm').send({ token }).expect(200);

    const user = await t.prisma.user.findUniqueOrThrow({
      where: { id: me.userId },
    });
    expect(user.email).toBe(newEmail);
    expect(user.emailVerified).toBe(true);
    await login(t, newEmail, me.password);
    await t
      .http()
      .post('/auth/login')
      .send({ email: me.email, password: me.password })
      .expect(401);
    // The old address is told about the change.
    expect(t.mailer.last(me.email)?.text).toContain(newEmail);
    // The link is single use.
    const again = await t.http().post('/email-change/confirm').send({ token });
    expect(again.status).toBe(400);
    expect(again.body.code).toBe('INVALID_LINK');
  });

  it('Confirmar cambio de email: enlace vencido, alterado o reemplazado', async () => {
    const me = await signedIn();
    const first = uniqueEmail('first');
    const second = uniqueEmail('second');
    await me
      .requestChange({ newEmail: first, currentPassword: me.password })
      .expect(202);
    const firstToken = extractToken(t.mailer.last(first));
    await me
      .requestChange({ newEmail: second, currentPassword: me.password })
      .expect(202);
    const secondToken = extractToken(t.mailer.last(second));

    // A newer request replaces the older link.
    await t
      .http()
      .post('/email-change/confirm')
      .send({ token: firstToken })
      .expect(400);
    await t
      .http()
      .post('/email-change/confirm')
      .send({ token: `${secondToken}x` })
      .expect(400);
    await t.prisma.oneTimeToken.updateMany({
      where: { userId: me.userId, purpose: 'EMAIL_CHANGE' },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    await t
      .http()
      .post('/email-change/confirm')
      .send({ token: secondToken })
      .expect(400);

    const user = await t.prisma.user.findUniqueOrThrow({
      where: { id: me.userId },
    });
    expect(user.email).toBe(me.email);
  });

  it('Nuevo email ya en uso', async () => {
    const me = await signedIn();
    const other = await createVerifiedUser(t);
    t.mailer.clear();
    const free = uniqueEmail('free');
    const valid = await me.requestChange({
      newEmail: free,
      currentPassword: me.password,
    });
    t.mailer.clear();
    await t.prisma.oneTimeToken.deleteMany({});
    const otherBefore = await t.prisma.user.findUniqueOrThrow({
      where: { id: other.userId },
    });
    const meBefore = await t.prisma.user.findUniqueOrThrow({
      where: { id: me.userId },
    });

    const taken = await me.requestChange({
      newEmail: other.email.toUpperCase(),
      currentPassword: me.password,
    });

    expect(taken.status).toBe(valid.status);
    expect(taken.body).toEqual(valid.body);
    expect(taken.headers['content-length']).toBe(
      valid.headers['content-length'],
    );
    // No link is issued, nothing is sent to the other account, nothing changes.
    expect(t.mailer.to(other.email)).toHaveLength(0);
    expect(await t.prisma.oneTimeToken.count()).toBe(0);
    expect(
      await t.prisma.user.findUniqueOrThrow({ where: { id: other.userId } }),
    ).toEqual(otherBefore);
    expect(
      await t.prisma.user.findUniqueOrThrow({ where: { id: me.userId } }),
    ).toEqual(meBefore);
    // The requester's current address still gets the same notice.
    expect(t.mailer.to(me.email)).toHaveLength(1);
  });

  it('Nuevo email ya en uso: la confirmación falla si lo tomaron entre la solicitud y el clic', async () => {
    const me = await signedIn();
    const target = uniqueEmail('contested');
    await me
      .requestChange({ newEmail: target, currentPassword: me.password })
      .expect(202);
    const token = extractToken(t.mailer.last(target));
    await createVerifiedUser(t, { email: target });

    const res = await t.http().post('/email-change/confirm').send({ token });

    expect(res.status).toBe(400);
    const user = await t.prisma.user.findUniqueOrThrow({
      where: { id: me.userId },
    });
    expect(user.email).toBe(me.email);
  });

  it('Perfil ajeno', async () => {
    const alice = await signedIn({ name: 'Alice' });
    const bob = await createVerifiedUser(t, { name: 'Bob' });
    const nobody = '3f1b2a54-62a4-4b5f-9c07-7d3b9f6c2e11';

    const read = await t
      .http()
      .get(`/users/${bob.userId}/profile`)
      .set('Cookie', alice.cookie);
    const readMissing = await t
      .http()
      .get(`/users/${nobody}/profile`)
      .set('Cookie', alice.cookie);
    const write = await t
      .http()
      .put(`/users/${bob.userId}/profile`)
      .set('Origin', WEB_ORIGIN)
      .set('Cookie', alice.cookie)
      .send({ name: 'Hacked' });
    const writeMissing = await t
      .http()
      .put(`/users/${nobody}/profile`)
      .set('Origin', WEB_ORIGIN)
      .set('Cookie', alice.cookie)
      .send({ name: 'Hacked' });

    // 404 whether the other user exists or not: nothing to tell them apart.
    for (const res of [read, readMissing, write, writeMissing]) {
      expect(res.status).toBe(404);
    }
    expect(read.body).toEqual(readMissing.body);
    expect(write.body).toEqual(writeMissing.body);
    expect(JSON.stringify(read.body)).not.toContain('Bob');
    const row = await t.prisma.user.findUniqueOrThrow({
      where: { id: bob.userId },
    });
    expect(row.name).toBe('Bob');
    // Own profile through the same route works.
    const own = await t
      .http()
      .get(`/users/${alice.userId}/profile`)
      .set('Cookie', alice.cookie)
      .expect(200);
    expect(own.body.user.name).toBe('Alice');
  });
});
