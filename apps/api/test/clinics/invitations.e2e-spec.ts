import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  extractLink,
  extractToken,
} from '../../src/identity/infrastructure/mail/in-memory-mailer.js';
import { hashToken } from '../../src/identity/infrastructure/persistence/one-time-token.service.js';
import {
  STRONG_PASSWORD,
  WEB_ORIGIN,
  createTestApp,
  createVerifiedUser,
  login,
  resetDatabase,
  uniqueEmail,
  type TestApp,
} from '../support/app.js';
import { DAY_MS } from '../support/clock.js';
import {
  actorFrom,
  addMember,
  createClinic,
  googleSignInIncomplete,
  inviteByEmail,
  signedInUser,
  withGoogleApp,
} from '../support/clinics.js';

describe('HU-013 Invitaciones', () => {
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
    t.clock.reset();
  });

  const lookup = (token: string) =>
    t.http().post('/invitations/lookup').send({ token });

  it('Enviar invitación', async () => {
    const admin = await signedInUser(t);
    const clinicId = await createClinic(admin);
    const existing = await signedInUser(t);
    const unknown = uniqueEmail('nuevo');
    const sentAt = t.clock.now().getTime();

    const withAccount = await admin.req(
      'post',
      `/clinics/${clinicId}/invitations`,
      { email: existing.email.toUpperCase(), role: 'MEMBER' },
    );
    const withoutAccount = await admin.req(
      'post',
      `/clinics/${clinicId}/invitations`,
      { email: unknown, role: 'ADMIN' },
    );

    // Same response whether or not an account exists for the email.
    expect(withAccount.status).toBe(202);
    expect(withoutAccount.status).toBe(202);
    const shape = (body: { invitation: Record<string, unknown> }) =>
      Object.keys(body.invitation).sort();
    expect(shape(withAccount.body)).toEqual(shape(withoutAccount.body));
    expect(withAccount.body.invitation.status).toBe('PENDING');
    expect(withoutAccount.body.invitation.status).toBe('PENDING');
    // An identical email is sent to both, with a single-use link to the web app.
    const mailA = t.mailer.last(existing.email)!;
    const mailB = t.mailer.last(unknown)!;
    const strip = (text: string) => text.replace(/token=\S+/, 'token=X');
    expect(mailA.subject).toBe(
      mailB.subject.replace('administrador', 'miembro'),
    );
    expect(strip(extractLink(mailA))).toBe(strip(extractLink(mailB)));
    expect(extractLink(mailA)).toMatch(
      /^http:\/\/localhost:3000\/accept-invitation\?token=/,
    );
    expect(mailA.text).toContain('Clínica Sonrisa');
    expect(mailA.text).toContain('7 días');
    // Valid for 7 days; only the hash of the token is stored.
    const rows = await t.prisma.clinicInvitation.findMany({
      orderBy: { createdAt: 'asc' },
    });
    expect(rows.map((r) => r.role).sort()).toEqual(['ADMIN', 'MEMBER']);
    for (const row of rows) {
      expect(
        Math.abs(row.expiresAt.getTime() - (sentAt + 7 * DAY_MS)),
      ).toBeLessThan(5000);
      expect(row.status).toBe('PENDING');
    }
    const token = extractToken(mailA);
    expect(rows.map((r) => r.tokenHash)).toContain(hashToken(token));
    expect(JSON.stringify(rows)).not.toContain(token);
    // Pending in the clinic panel.
    const panel = await admin
      .req('get', `/clinics/${clinicId}/invitations`)
      .expect(200);
    expect(panel.body.invitations).toHaveLength(2);
    expect(
      panel.body.invitations.every(
        (i: { status: string }) => i.status === 'PENDING',
      ),
    ).toBe(true);
    // Re-inviting a pending email replaces its link instead of duplicating it.
    await admin
      .req('post', `/clinics/${clinicId}/invitations`, {
        email: unknown,
        role: 'ADMIN',
      })
      .expect(202);
    expect(await t.prisma.clinicInvitation.count()).toBe(2);
    // Invalid input is rejected per field.
    const bad = await admin.req('post', `/clinics/${clinicId}/invitations`, {
      email: 'no-es-email',
      role: 'OWNER',
    });
    expect(bad.status).toBe(400);
    expect(Object.keys(bad.body.fields).sort()).toEqual(['email', 'role']);
  });

  it('Enviar invitación: un fallo del correo no cambia la respuesta', async () => {
    const admin = await signedInUser(t);
    const clinicId = await createClinic(admin);
    t.mailer.failing = true;
    try {
      const res = await admin.req('post', `/clinics/${clinicId}/invitations`, {
        email: uniqueEmail(),
        role: 'MEMBER',
      });
      expect(res.status).toBe(202);
    } finally {
      t.mailer.failing = false;
    }
    expect(
      await t.prisma.auditEvent.count({
        where: { action: 'mail.delivery', result: 'failure' },
      }),
    ).toBe(1);
  });

  it('Enviar invitación: si el correo falla la invitación no se pierde, queda auditado y se puede reenviar', async () => {
    const admin = await signedInUser(t);
    const clinicId = await createClinic(admin);
    const invitee = await signedInUser(t, { name: 'Invitado' });
    t.mailer.clear();
    t.mailer.failing = true;
    let created;
    try {
      created = await admin.req('post', `/clinics/${clinicId}/invitations`, {
        email: invitee.email,
        role: 'MEMBER',
      });
      expect(created.status).toBe(202);
      // Resending while the relay is still down is also accepted, not lost.
      const stuck = await admin.req(
        'post',
        `/clinics/${clinicId}/invitations/${
          (await t.prisma.clinicInvitation.findFirstOrThrow()).id
        }/resend`,
      );
      expect(stuck.status).toBe(202);
    } finally {
      t.mailer.failing = false;
    }
    // No state lost: one pending invitation, nothing delivered, both failures audited.
    expect(t.mailer.to(invitee.email)).toHaveLength(0);
    const invitations = await t.prisma.clinicInvitation.findMany();
    expect(invitations).toHaveLength(1);
    expect(invitations[0]).toMatchObject({ status: 'PENDING' });
    const failures = await t.prisma.auditEvent.findMany({
      where: { action: 'mail.delivery', result: 'failure' },
    });
    expect(failures).toHaveLength(2);
    expect(JSON.stringify(failures)).not.toContain('simulated mail relay');
    // Once the relay is back the person resends and the invitee can join.
    await admin
      .req(
        'post',
        `/clinics/${clinicId}/invitations/${invitations[0]!.id}/resend`,
      )
      .expect(202);
    const token = extractToken(t.mailer.last(invitee.email));
    await invitee.req('post', '/invitations/accept', { token }).expect(200);
    expect(
      await t.prisma.clinicMembership.count({
        where: { userId: invitee.userId },
      }),
    ).toBe(1);
  });

  it('Aceptar con la cuenta correcta', async () => {
    const admin = await signedInUser(t);
    const clinicId = await createClinic(admin);
    const invitee = await signedInUser(t, { name: 'Invitado' });
    const { token, invitationId } = await inviteByEmail(
      t,
      admin,
      clinicId,
      invitee.email,
      'ADMIN',
    );

    const res = await invitee.req('post', '/invitations/accept', { token });

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ clinicId, role: 'ADMIN' });
    const membership = await t.prisma.clinicMembership.findUniqueOrThrow({
      where: { clinicId_userId: { clinicId, userId: invitee.userId } },
    });
    expect(membership.role).toBe('ADMIN');
    const invitation = await t.prisma.clinicInvitation.findUniqueOrThrow({
      where: { id: invitationId },
    });
    expect(invitation.status).toBe('ACCEPTED');
    // The link is single use.
    const again = await invitee.req('post', '/invitations/accept', { token });
    expect(again.status).toBe(400);
    expect(again.body.code).toBe('INVALID_INVITATION');
    expect((await lookup(token)).body).toEqual({ valid: false });
    expect(
      await t.prisma.clinicMembership.count({
        where: { userId: invitee.userId },
      }),
    ).toBe(1);
    // Joining grants no access to other members' private data.
    await invitee.req('get', `/users/${admin.userId}/profile`).expect(404);
    const sessions = await invitee.req('get', '/sessions').expect(200);
    expect(sessions.body.sessions).toHaveLength(1);
    expect(
      await t.prisma.auditEvent.count({
        where: { action: 'clinic.invitation.accept' },
      }),
    ).toBe(1);
  });

  it('Invitado sin cuenta', async () => {
    const admin = await signedInUser(t);
    const clinicId = await createClinic(admin, { name: 'Clínica Norte' });
    const email = uniqueEmail('sincuenta');
    const { token } = await inviteByEmail(t, admin, clinicId, email);

    // Opening the link (anonymous) reveals only validity, clinic name and role.
    const opened = await lookup(token);
    expect(opened.status).toBe(200);
    expect(opened.body).toEqual({
      valid: true,
      clinicName: 'Clínica Norte',
      role: 'MEMBER',
    });
    // Without a session it cannot be accepted.
    await t
      .http()
      .post('/invitations/accept')
      .set('Origin', WEB_ORIGIN)
      .send({ token })
      .expect(401);

    // They sign up, verify the email, and can then accept while it is valid.
    const created = await createVerifiedUser(t, {
      email,
      name: 'Recién llegado',
    });
    const cookie = await login(t, email, STRONG_PASSWORD);
    const invitee = actorFrom(t, created, cookie, 'Recién llegado');
    const res = await invitee.req('post', '/invitations/accept', { token });
    expect(res.status).toBe(200);
    expect(
      await t.prisma.clinicMembership.count({
        where: { clinicId, userId: created.userId },
      }),
    ).toBe(1);
  });

  it('Aceptar con otra cuenta', async () => {
    const admin = await signedInUser(t);
    const clinicId = await createClinic(admin);
    const invited = await signedInUser(t);
    const intruder = await signedInUser(t);
    const { token, invitationId } = await inviteByEmail(
      t,
      admin,
      clinicId,
      invited.email,
    );

    const accept = await intruder.req('post', '/invitations/accept', { token });
    const reject = await intruder.req('post', '/invitations/reject', { token });

    for (const res of [accept, reject]) {
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('INVITATION_EMAIL_MISMATCH');
    }
    expect(
      await t.prisma.clinicMembership.count({
        where: { userId: intruder.userId },
      }),
    ).toBe(0);
    const row = await t.prisma.clinicInvitation.findUniqueOrThrow({
      where: { id: invitationId },
    });
    expect(row.status).toBe('PENDING');
    // The invitation still works for the right account.
    await invited.req('post', '/invitations/accept', { token }).expect(200);
  });

  it('Aceptar con perfil incompleto', async () => {
    await withGoogleApp(async (g, mock) => {
      const admin = await signedInUser(g);
      const clinicId = await createClinic(admin);
      const email = uniqueEmail('gpend');
      const { token, invitationId } = await inviteByEmail(
        g,
        admin,
        clinicId,
        email,
      );
      // Google account with the invited (verified) email, specialty still null.
      const google = await googleSignInIncomplete(g, mock, email);

      const accept = await google.req('post', '/invitations/accept', { token });
      const reject = await google.req('post', '/invitations/reject', { token });

      for (const res of [accept, reject]) {
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('PROFILE_INCOMPLETE');
      }
      expect(
        await g.prisma.clinicMembership.count({
          where: { userId: google.userId },
        }),
      ).toBe(0);
      expect(
        (
          await g.prisma.clinicInvitation.findUniqueOrThrow({
            where: { id: invitationId },
          })
        ).status,
      ).toBe('PENDING');
      // After completing the profile the same link can be accepted.
      await google
        .req('put', `/users/${google.userId}/profile`, {
          accountType: 'PROFESSIONAL',
          specialty: 'ENDODONTICS',
        })
        .expect(200);
      await google.req('post', '/invitations/accept', { token }).expect(200);
    });
  });

  it('Rechazar invitación', async () => {
    const admin = await signedInUser(t);
    const clinicId = await createClinic(admin);
    const invitee = await signedInUser(t);
    const { token, invitationId } = await inviteByEmail(
      t,
      admin,
      clinicId,
      invitee.email,
    );

    await invitee.req('post', '/invitations/reject', { token }).expect(204);

    const row = await t.prisma.clinicInvitation.findUniqueOrThrow({
      where: { id: invitationId },
    });
    expect(row.status).toBe('REJECTED');
    // The ADMIN sees it was rejected.
    const list = await admin
      .req('get', `/clinics/${clinicId}/invitations`)
      .expect(200);
    expect(list.body.invitations).toHaveLength(1);
    expect(list.body.invitations[0]).toMatchObject({
      id: invitationId,
      status: 'REJECTED',
    });
    // The link is closed and no membership appears.
    const accept = await invitee.req('post', '/invitations/accept', { token });
    expect(accept.status).toBe(400);
    expect(
      await t.prisma.clinicMembership.count({
        where: { userId: invitee.userId },
      }),
    ).toBe(0);
    // A new invitation is possible after a rejection.
    await inviteByEmail(t, admin, clinicId, invitee.email);
    expect(await t.prisma.clinicInvitation.count()).toBe(2);
  });

  it('Revocar o reenviar', async () => {
    const admin = await signedInUser(t);
    const clinicId = await createClinic(admin);
    const invitee = await signedInUser(t);

    // Revoke.
    const first = await inviteByEmail(t, admin, clinicId, invitee.email);
    await admin
      .req(
        'post',
        `/clinics/${clinicId}/invitations/${first.invitationId}/revoke`,
      )
      .expect(204);
    expect(
      (await invitee.req('post', '/invitations/accept', { token: first.token }))
        .status,
    ).toBe(400);
    expect((await lookup(first.token)).body).toEqual({ valid: false });
    const afterRevoke = await admin.req(
      'get',
      `/clinics/${clinicId}/invitations`,
    );
    expect(afterRevoke.body.invitations).toHaveLength(0);
    // A closed invitation cannot be revoked or resent again.
    await admin
      .req(
        'post',
        `/clinics/${clinicId}/invitations/${first.invitationId}/revoke`,
      )
      .expect(409);
    await admin
      .req(
        'post',
        `/clinics/${clinicId}/invitations/${first.invitationId}/resend`,
      )
      .expect(409);

    // Resend: only the new link works.
    const second = await inviteByEmail(t, admin, clinicId, invitee.email);
    t.mailer.clear();
    await admin
      .req(
        'post',
        `/clinics/${clinicId}/invitations/${second.invitationId}/resend`,
      )
      .expect(202);
    const newToken = extractToken(t.mailer.last(invitee.email));
    expect(newToken).not.toBe(second.token);
    expect(
      (
        await invitee.req('post', '/invitations/accept', {
          token: second.token,
        })
      ).status,
    ).toBe(400);
    expect((await lookup(second.token)).body).toEqual({ valid: false });
    expect((await lookup(newToken)).body.valid).toBe(true);

    // A resend also renews an expired invitation.
    t.clock.advance(8 * DAY_MS);
    expect((await lookup(newToken)).body).toEqual({ valid: false });
    t.mailer.clear();
    await admin
      .req(
        'post',
        `/clinics/${clinicId}/invitations/${second.invitationId}/resend`,
      )
      .expect(202);
    const renewed = extractToken(t.mailer.last(invitee.email));
    await invitee
      .req('post', '/invitations/accept', { token: renewed })
      .expect(200);
    expect(
      await t.prisma.auditEvent.count({
        where: {
          action: {
            in: ['clinic.invitation.revoke', 'clinic.invitation.resend'],
          },
        },
      }),
    ).toBe(3);
  });

  it('Enlace vencido, usado o alterado', async () => {
    const admin = await signedInUser(t);
    const clinicId = await createClinic(admin);
    const invitee = await signedInUser(t);
    const members = () =>
      t.prisma.clinicMembership.count({ where: { userId: invitee.userId } });

    // Expired: valid just before 7 days, invalid after.
    const expiring = await inviteByEmail(t, admin, clinicId, invitee.email);
    t.clock.advance(7 * DAY_MS - 60_000);
    expect((await lookup(expiring.token)).body.valid).toBe(true);
    t.clock.advance(120_000);
    expect((await lookup(expiring.token)).body).toEqual({ valid: false });
    const expired = await invitee.req('post', '/invitations/accept', {
      token: expiring.token,
    });
    expect(expired.status).toBe(400);
    expect(expired.body.code).toBe('INVALID_INVITATION');
    expect(await members()).toBe(0);

    // Tampered: altered, truncated or invented tokens.
    t.clock.reset();
    const fresh = await inviteByEmail(t, admin, clinicId, invitee.email);
    const flipped = `${fresh.token.slice(0, -1)}${fresh.token.endsWith('A') ? 'B' : 'A'}`;
    for (const bad of [
      `${fresh.token}x`,
      fresh.token.slice(1),
      flipped,
      'inventado',
    ]) {
      const res = await invitee.req('post', '/invitations/accept', {
        token: bad,
      });
      expect(res.status, bad).toBe(400);
      expect((await lookup(bad)).body).toEqual({ valid: false });
    }
    expect(await members()).toBe(0);

    // Used, then revoked-after-use is irrelevant: the used link stays dead.
    await invitee
      .req('post', '/invitations/accept', { token: fresh.token })
      .expect(200);
    expect(
      (await invitee.req('post', '/invitations/accept', { token: fresh.token }))
        .status,
    ).toBe(400);
    expect(await members()).toBe(1);
    // Rejected and revoked links are covered by their own scenarios.
  });

  it('Aceptar dos veces a la vez crea una sola membresía', async () => {
    const admin = await signedInUser(t);
    const clinicId = await createClinic(admin);
    const invitee = await signedInUser(t);
    const { token } = await inviteByEmail(t, admin, clinicId, invitee.email);

    const results = await Promise.all(
      Array.from({ length: 6 }, () =>
        invitee.req('post', '/invitations/accept', { token }),
      ),
    );

    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    for (const r of results.filter((r) => r.status !== 200)) {
      expect([400, 409]).toContain(r.status);
    }
    expect(
      await t.prisma.clinicMembership.count({
        where: { clinicId, userId: invitee.userId },
      }),
    ).toBe(1);
    // The database itself refuses a duplicate membership.
    await expect(
      t.prisma.clinicMembership.create({
        data: { clinicId, userId: invitee.userId, role: 'MEMBER' },
      }),
    ).rejects.toMatchObject({ code: 'P2002' });
  });

  it('Ya es miembro', async () => {
    const admin = await signedInUser(t);
    const clinicId = await createClinic(admin);
    const member = await signedInUser(t);
    await addMember(t, admin, clinicId, member);
    t.mailer.clear();
    const before = await t.prisma.clinicInvitation.count();

    for (const email of [
      member.email,
      member.email.toUpperCase(),
      admin.email,
    ]) {
      const res = await admin.req('post', `/clinics/${clinicId}/invitations`, {
        email,
        role: 'ADMIN',
      });
      expect(res.status, email).toBe(409);
      expect(res.body.code).toBe('ALREADY_MEMBER');
    }
    expect(await t.prisma.clinicInvitation.count()).toBe(before);
    expect(t.mailer.outbox).toHaveLength(0);
  });

  it('Usuario no autorizado', async () => {
    const admin = await signedInUser(t);
    const clinicId = await createClinic(admin, { name: 'Clínica Secreta' });
    const member = await signedInUser(t);
    await addMember(t, admin, clinicId, member);
    const outsider = await signedInUser(t);
    const pending = await inviteByEmail(
      t,
      admin,
      clinicId,
      uniqueEmail('pend'),
    );
    t.mailer.clear();
    const target = uniqueEmail('target');
    const snapshot = async () =>
      JSON.stringify(
        await t.prisma.clinicInvitation.findMany({ orderBy: { id: 'asc' } }),
      );
    const before = await snapshot();

    const attempts = (actor: typeof member) => [
      actor.req('post', `/clinics/${clinicId}/invitations`, {
        email: target,
        role: 'MEMBER',
      }),
      actor.req('get', `/clinics/${clinicId}/invitations`),
      actor.req(
        'post',
        `/clinics/${clinicId}/invitations/${pending.invitationId}/revoke`,
      ),
      actor.req(
        'post',
        `/clinics/${clinicId}/invitations/${pending.invitationId}/resend`,
      ),
    ];
    for (const res of await Promise.all(attempts(member))) {
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('CLINIC_ADMIN_REQUIRED');
    }
    const ghost = '3f1b2a54-62a4-4b5f-9c07-7d3b9f6c2e11';
    const nonexistent = await outsider.req(
      'get',
      `/clinics/${ghost}/invitations`,
    );
    for (const res of await Promise.all(attempts(outsider))) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual(nonexistent.body);
      expect(JSON.stringify(res.body)).not.toContain('Secreta');
    }
    expect(await snapshot()).toBe(before);
    expect(t.mailer.outbox).toHaveLength(0);
    // An invitation id of another clinic is not found either.
    const other = await createClinic(admin, { name: 'Otra' });
    await admin
      .req(
        'post',
        `/clinics/${other}/invitations/${pending.invitationId}/revoke`,
      )
      .expect(404);
  });
});
