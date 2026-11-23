import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createTestApp,
  login,
  resetDatabase,
  type TestApp,
} from '../support/app.js';
import {
  addMember,
  createClinic,
  inviteByEmail,
  signedInUser,
} from '../support/clinics.js';

describe('HU-014 Multimembresía', () => {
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

  const membershipOf = (clinicId: string, userId: string) =>
    t.prisma.clinicMembership.findUnique({
      where: { clinicId_userId: { clinicId, userId } },
    });

  it('Pertenecer a varias clínicas', async () => {
    const adminA = await signedInUser(t);
    const adminB = await signedInUser(t);
    const pro = await signedInUser(t);
    const clinicA = await createClinic(adminA, { name: 'Clínica A' });
    const clinicB = await createClinic(adminB, { name: 'Clínica B' });
    await addMember(t, adminA, clinicA, pro, 'MEMBER');

    const { token } = await inviteByEmail(
      t,
      adminB,
      clinicB,
      pro.email,
      'ADMIN',
    );
    await pro.req('post', '/invitations/accept', { token }).expect(200);

    const mine = await pro.req('get', '/clinics').expect(200);
    const roles = Object.fromEntries(
      mine.body.clinics.map((c: { id: string; role: string }) => [
        c.id,
        c.role,
      ]),
    );
    expect(roles).toEqual({ [clinicA]: 'MEMBER', [clinicB]: 'ADMIN' });
    expect(
      await t.prisma.clinicMembership.count({ where: { userId: pro.userId } }),
    ).toBe(2);
  });

  it('Roles independientes por clínica', async () => {
    const owner = await signedInUser(t);
    const pro = await signedInUser(t);
    const target = await signedInUser(t);
    const clinicA = await createClinic(pro, { name: 'Clínica A' });
    const clinicB = await createClinic(owner, { name: 'Clínica B' });
    const targetMembership = await addMember(t, owner, clinicB, target);
    await addMember(t, owner, clinicB, pro, 'MEMBER');

    // ADMIN in A: manages A.
    await pro
      .req('patch', `/clinics/${clinicA}`, { name: 'A renombrada' })
      .expect(200);
    // MEMBER in B: every management call is rejected, evaluated per clinic.
    const attempts = [
      pro.req('patch', `/clinics/${clinicB}`, { name: 'Hackeada' }),
      pro.req('post', `/clinics/${clinicB}/invitations`, {
        email: 'x@example.test',
        role: 'MEMBER',
      }),
      pro.req('patch', `/clinics/${clinicB}/members/${targetMembership}`, {
        role: 'ADMIN',
      }),
      pro.req('delete', `/clinics/${clinicB}/members/${targetMembership}`),
    ];
    for (const res of await Promise.all(attempts)) {
      expect(res.status).toBe(403);
    }
    expect(
      (await t.prisma.clinic.findUniqueOrThrow({ where: { id: clinicB } }))
        .name,
    ).toBe('Clínica B');
    expect((await membershipOf(clinicB, target.userId))?.role).toBe('MEMBER');
    // The role is read on every request: promoted in B, it applies at once.
    const proInB = await membershipOf(clinicB, pro.userId);
    await owner
      .req('patch', `/clinics/${clinicB}/members/${proInB!.id}`, {
        role: 'ADMIN',
      })
      .expect(200);
    await pro
      .req('patch', `/clinics/${clinicB}`, { name: 'B renombrada' })
      .expect(200);
  });

  it('ADMIN quita a un miembro', async () => {
    const admin = await signedInUser(t);
    const other = await signedInUser(t);
    const clinicId = await createClinic(admin);
    const otherClinic = await createClinic(other, { name: 'Propia' });
    const otherMembership = await addMember(t, admin, clinicId, other, 'ADMIN');
    const before = await t.prisma.session.count({
      where: { userId: other.userId },
    });
    await other.req('get', `/clinics/${clinicId}/members`).expect(200);

    // Removing another ADMIN is fine while one ADMIN remains.
    await admin
      .req('delete', `/clinics/${clinicId}/members/${otherMembership}`)
      .expect(204);

    // Effective on the very next request, with the same session cookie.
    const denied = await other.req('get', `/clinics/${clinicId}/members`);
    expect(denied.status).toBe(404);
    await other.req('patch', `/clinics/${clinicId}`, { name: 'x' }).expect(404);
    // Account, other memberships and private data are intact.
    await login(t, other.email, other.password);
    expect(await membershipOf(clinicId, other.userId)).toBeNull();
    expect((await membershipOf(otherClinic, other.userId))?.role).toBe('ADMIN');
    expect(
      await t.prisma.session.count({ where: { userId: other.userId } }),
    ).toBeGreaterThanOrEqual(before);
    await other.req('get', `/users/${other.userId}/profile`).expect(200);
    const audit = await t.prisma.auditEvent.findFirstOrThrow({
      where: { action: 'clinic.member.remove' },
    });
    expect(audit).toMatchObject({
      actorUserId: admin.userId,
      targetId: clinicId,
      metadata: { memberId: otherMembership },
    });
    // The remaining sole ADMIN cannot be removed.
    const mine = await membershipOf(clinicId, admin.userId);
    const last = await admin.req(
      'delete',
      `/clinics/${clinicId}/members/${mine!.id}`,
    );
    expect(last.status).toBe(409);
    expect(last.body.code).toBe('LAST_ADMIN');
  });

  it('Salir voluntariamente', async () => {
    const admin = await signedInUser(t);
    const member = await signedInUser(t);
    const clinicId = await createClinic(admin);
    const second = await createClinic(member, { name: 'Segunda' });
    await addMember(t, admin, clinicId, member);

    await member.req('post', `/clinics/${clinicId}/leave`).expect(204);

    expect(await membershipOf(clinicId, member.userId)).toBeNull();
    await member.req('get', `/clinics/${clinicId}`).expect(404);
    expect(await membershipOf(second, member.userId)).not.toBeNull();
    await member.req('get', `/users/${member.userId}/profile`).expect(200);
    expect(await t.prisma.user.count({ where: { id: member.userId } })).toBe(1);
    expect(
      await t.prisma.auditEvent.count({
        where: { action: 'clinic.member.leave', actorUserId: member.userId },
      }),
    ).toBe(1);
    // An ADMIN may leave when another ADMIN exists.
    await addMember(t, admin, clinicId, member, 'ADMIN');
    await admin.req('post', `/clinics/${clinicId}/leave`).expect(204);
  });

  it('Volver a una clínica', async () => {
    const admin = await signedInUser(t);
    const pro = await signedInUser(t);
    const clinicId = await createClinic(admin);
    const first = await inviteByEmail(t, admin, clinicId, pro.email);
    await pro
      .req('post', '/invitations/accept', { token: first.token })
      .expect(200);
    const oldMembership = (await membershipOf(clinicId, pro.userId))!;
    await pro.req('post', `/clinics/${clinicId}/leave`).expect(204);

    // Nothing brings them back by itself: not the old link, not the old row.
    expect(
      (await pro.req('post', '/invitations/accept', { token: first.token }))
        .status,
    ).toBe(400);
    expect(await membershipOf(clinicId, pro.userId)).toBeNull();
    await pro.req('get', `/clinics/${clinicId}`).expect(404);

    // A new invitation creates a brand new membership.
    const second = await inviteByEmail(t, admin, clinicId, pro.email, 'ADMIN');
    await pro
      .req('post', '/invitations/accept', { token: second.token })
      .expect(200);
    const fresh = (await membershipOf(clinicId, pro.userId))!;
    expect(fresh.id).not.toBe(oldMembership.id);
    expect(fresh.role).toBe('ADMIN');
    expect(
      await t.prisma.clinicMembership.count({
        where: { clinicId, userId: pro.userId },
      }),
    ).toBe(1);
  });

  it('Usuario no autorizado', async () => {
    const admin = await signedInUser(t);
    const member = await signedInUser(t);
    const peer = await signedInUser(t);
    const outsider = await signedInUser(t);
    const clinicId = await createClinic(admin);
    const peerMembership = await addMember(t, admin, clinicId, peer);
    await addMember(t, admin, clinicId, member);
    const adminMembership = (await membershipOf(clinicId, admin.userId))!.id;
    const other = await createClinic(outsider, { name: 'Ajena' });
    const rows = async () =>
      JSON.stringify(
        await t.prisma.clinicMembership.findMany({ orderBy: { id: 'asc' } }),
      );
    const before = await rows();

    const byMember = await Promise.all([
      member.req('delete', `/clinics/${clinicId}/members/${peerMembership}`),
      member.req('delete', `/clinics/${clinicId}/members/${adminMembership}`),
    ]);
    for (const res of byMember) {
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('CLINIC_ADMIN_REQUIRED');
    }
    const byOutsider = await Promise.all([
      outsider.req('delete', `/clinics/${clinicId}/members/${peerMembership}`),
      outsider.req('delete', `/clinics/${clinicId}/members/${adminMembership}`),
    ]);
    for (const res of byOutsider) expect(res.status).toBe(404);
    // A membership id from another clinic is not found for its own ADMIN.
    await admin
      .req('delete', `/clinics/${other}/members/${peerMembership}`)
      .expect(404);
    await admin
      .req(
        'delete',
        `/clinics/${clinicId}/members/${(await membershipOf(other, outsider.userId))!.id}`,
      )
      .expect(404);
    expect(await rows()).toBe(before);
  });
});
