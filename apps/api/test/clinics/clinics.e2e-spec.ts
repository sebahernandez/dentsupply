import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { normalizeRut } from '../../src/clinics/domain/rut.js';
import {
  WEB_ORIGIN,
  uniqueEmail,
  createTestApp,
  resetDatabase,
  type TestApp,
} from '../support/app.js';
import {
  addMember,
  createClinic,
  googleSignInIncomplete,
  signedInUser,
  withGoogleApp,
  type Actor,
} from '../support/clinics.js';

describe('HU-012 Crear clínica', () => {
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

  it('Crear clínica', async () => {
    const dra = await signedInUser(t);

    const res = await dra.req('post', '/clinics', {
      name: '  Clínica Sonrisa  ',
    });

    expect(res.status).toBe(201);
    expect(res.body.clinic).toMatchObject({
      name: 'Clínica Sonrisa',
      rut: null,
      role: 'ADMIN',
    });
    const clinicId = res.body.clinic.id as string;
    const membership = await t.prisma.clinicMembership.findUniqueOrThrow({
      where: { clinicId_userId: { clinicId, userId: dra.userId } },
    });
    expect(membership.role).toBe('ADMIN');
    expect(await t.prisma.clinic.count()).toBe(1);
    const event = await t.prisma.auditEvent.findFirstOrThrow({
      where: { action: 'clinic.create' },
    });
    expect(event).toMatchObject({
      actorUserId: dra.userId,
      result: 'success',
      targetType: 'clinic',
      targetId: clinicId,
    });
    // The creator sees it in their clinic list, as ADMIN.
    const mine = await dra.req('get', '/clinics').expect(200);
    expect(mine.body.clinics).toHaveLength(1);
    expect(mine.body.clinics[0]).toMatchObject({ id: clinicId, role: 'ADMIN' });
  });

  it('RUT de la clínica', async () => {
    const dra = await signedInUser(t);

    // Valid in several common formats; stored normalized.
    for (const [input, stored] of [
      ['12.345.678-5', '12345678-5'],
      ['12345678-5', '12345678-5'],
      ['76.354.771-k', '76354771-K'],
    ] as const) {
      const ok = await dra.req('post', '/clinics', {
        name: 'Con RUT',
        rut: input,
      });
      expect(ok.status, input).toBe(201);
      expect(ok.body.clinic.rut).toBe(stored);
    }
    // Not unique: another clinic can use the same RUT (branches).
    await dra
      .req('post', '/clinics', { name: 'Sucursal', rut: '12345678-5' })
      .expect(201);
    // May be omitted, or sent empty/null.
    for (const rut of [undefined, '', null]) {
      const res = await dra.req('post', '/clinics', { name: 'Sin RUT', rut });
      expect(res.status).toBe(201);
      expect(res.body.clinic.rut).toBeNull();
    }
    const before = await t.prisma.clinic.count();

    // Invalid check digit or format: rejected with a field error.
    for (const bad of ['12.345.678-9', '12345678-K', 'abc', '1-9']) {
      const res = await dra.req('post', '/clinics', { name: 'Mala', rut: bad });
      expect(res.status, bad).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(Object.keys(res.body.fields)).toEqual(['rut']);
    }
    expect(await t.prisma.clinic.count()).toBe(before);

    // Editing validates the RUT too, and keeps the stored one on failure.
    const clinicId = await createClinic(dra, {
      name: 'Editable',
      rut: '12345678-5',
    });
    const invalid = await dra.req('patch', `/clinics/${clinicId}`, {
      rut: '12.345.678-0',
    });
    expect(invalid.status).toBe(400);
    expect(
      (await t.prisma.clinic.findUniqueOrThrow({ where: { id: clinicId } }))
        .rut,
    ).toBe('12345678-5');
    const edited = await dra
      .req('patch', `/clinics/${clinicId}`, { rut: '7.654.321-6' })
      .expect(200);
    expect(edited.body.clinic.rut).toBe('7654321-6');
    const cleared = await dra
      .req('patch', `/clinics/${clinicId}`, { rut: null })
      .expect(200);
    expect(cleared.body.clinic.rut).toBeNull();
    // Every normalized value stored in the database is itself valid.
    for (const row of await t.prisma.clinic.findMany()) {
      if (row.rut) expect(normalizeRut(row.rut)).toBe(row.rut);
    }
  });

  it('Recursos privados no se transfieren', async () => {
    const owner = await signedInUser(t, { name: 'Titular' });
    const peer = await signedInUser(t, { name: 'Colega' });
    // The owner holds a second session of their own: private data that exists today.
    await owner.req('get', '/sessions').expect(200);
    const sessionsBefore = await t.prisma.session.findMany({
      where: { userId: owner.userId },
      orderBy: { id: 'asc' },
    });

    const clinicId = await createClinic(owner);
    await addMember(t, owner, clinicId, peer, 'ADMIN');

    // Ownership did not move: same rows, same userId.
    const sessionsAfter = await t.prisma.session.findMany({
      where: { userId: owner.userId },
      orderBy: { id: 'asc' },
    });
    expect(sessionsAfter.map((s) => [s.id, s.userId])).toEqual(
      sessionsBefore.map((s) => [s.id, s.userId]),
    );
    const clinicColumns = Object.keys(
      await t.prisma.clinic.findUniqueOrThrow({ where: { id: clinicId } }),
    );
    expect(clinicColumns.sort()).toEqual(
      ['createdAt', 'id', 'name', 'rut', 'updatedAt'].sort(),
    );
    // A fellow ADMIN of the clinic cannot see them.
    const theirSessions = await peer.req('get', '/sessions').expect(200);
    const ids = theirSessions.body.sessions.map((s: { id: string }) => s.id);
    for (const row of sessionsBefore) expect(ids).not.toContain(row.id);
    await peer.req('get', `/users/${owner.userId}/profile`).expect(404);
  });

  it('Asignar otro administrador', async () => {
    const admin = await signedInUser(t);
    const colleague = await signedInUser(t);
    const clinicId = await createClinic(admin);
    const memberId = await addMember(t, admin, clinicId, colleague);

    const res = await admin.req(
      'patch',
      `/clinics/${clinicId}/members/${memberId}`,
      { role: 'ADMIN' },
    );

    expect(res.status).toBe(200);
    expect(res.body.member).toMatchObject({ id: memberId, role: 'ADMIN' });
    const row = await t.prisma.clinicMembership.findUniqueOrThrow({
      where: { id: memberId },
    });
    expect(row.role).toBe('ADMIN');
    const event = await t.prisma.auditEvent.findFirstOrThrow({
      where: { action: 'clinic.member.role_change' },
    });
    expect(event).toMatchObject({
      actorUserId: admin.userId,
      targetId: clinicId,
      metadata: { memberId, from: 'MEMBER', to: 'ADMIN' },
    });
    // The new ADMIN can now manage the clinic.
    await colleague
      .req('patch', `/clinics/${clinicId}`, { name: 'Renombrada' })
      .expect(200);
  });

  it('Último administrador', async () => {
    const admin = await signedInUser(t);
    const colleague = await signedInUser(t);
    const clinicId = await createClinic(admin);
    const myMembership = (
      await t.prisma.clinicMembership.findFirstOrThrow({
        where: { clinicId, userId: admin.userId },
      })
    ).id;
    const colleagueMembership = await addMember(t, admin, clinicId, colleague);

    const demote = await admin.req(
      'patch',
      `/clinics/${clinicId}/members/${myMembership}`,
      { role: 'MEMBER' },
    );
    const leave = await admin.req('post', `/clinics/${clinicId}/leave`);
    const removeSelf = await admin.req(
      'delete',
      `/clinics/${clinicId}/members/${myMembership}`,
    );

    for (const res of [demote, leave, removeSelf]) {
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('LAST_ADMIN');
    }
    const still = await t.prisma.clinicMembership.findUniqueOrThrow({
      where: { id: myMembership },
    });
    expect(still.role).toBe('ADMIN');

    // Once another ADMIN exists, the first one may step down and leave.
    await admin
      .req('patch', `/clinics/${clinicId}/members/${colleagueMembership}`, {
        role: 'ADMIN',
      })
      .expect(200);
    await admin
      .req('patch', `/clinics/${clinicId}/members/${myMembership}`, {
        role: 'MEMBER',
      })
      .expect(200);
    // Now the colleague is the sole ADMIN and is protected in turn.
    const colleagueDemote = await colleague.req(
      'patch',
      `/clinics/${clinicId}/members/${colleagueMembership}`,
      { role: 'MEMBER' },
    );
    expect(colleagueDemote.status).toBe(409);
    await admin.req('post', `/clinics/${clinicId}/leave`).expect(204);
  });

  it('Último administrador: dos ADMIN que renuncian a la vez no dejan la clínica sin ADMIN', async () => {
    const first = await signedInUser(t);
    const second = await signedInUser(t);
    const clinicId = await createClinic(first);
    await addMember(t, first, clinicId, second, 'ADMIN');

    const results = await Promise.all([
      first.req('post', `/clinics/${clinicId}/leave`),
      second.req('post', `/clinics/${clinicId}/leave`),
    ]);

    expect(results.map((r) => r.status).sort((x, y) => x - y)).toEqual([
      204, 409,
    ]);
    expect(
      await t.prisma.clinicMembership.count({
        where: { clinicId, role: 'ADMIN' },
      }),
    ).toBe(1);
  });

  it('Usuario no autorizado', async () => {
    // Unverified account: its session is blocked from creating clinics.
    const unverified = await signedInUser(t);
    await t.prisma.user.update({
      where: { id: unverified.userId },
      data: { emailVerified: false },
    });
    const denied = await unverified.req('post', '/clinics', { name: 'Nada' });
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe('CLINIC_CREATION_NOT_ALLOWED');
    // Anonymous callers and incomplete profiles are rejected too.
    const anonymous = await t
      .http()
      .post('/clinics')
      .set('Origin', WEB_ORIGIN)
      .send({ name: 'Nada' });
    expect(anonymous.status).toBe(401);
    expect(await t.prisma.clinic.count()).toBe(0);

    // A member without the ADMIN role cannot assign roles (nor edit).
    const admin = await signedInUser(t);
    const member = await signedInUser(t);
    const clinicId = await createClinic(admin);
    const memberId = await addMember(t, admin, clinicId, member);
    const adminMembership = await t.prisma.clinicMembership.findFirstOrThrow({
      where: { clinicId, userId: admin.userId },
    });
    const escalate = await member.req(
      'patch',
      `/clinics/${clinicId}/members/${memberId}`,
      { role: 'ADMIN' },
    );
    const demoteAdmin = await member.req(
      'patch',
      `/clinics/${clinicId}/members/${adminMembership.id}`,
      { role: 'MEMBER' },
    );
    const rename = await member.req('patch', `/clinics/${clinicId}`, {
      name: 'Hackeada',
    });
    for (const res of [escalate, demoteAdmin, rename]) {
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('CLINIC_ADMIN_REQUIRED');
    }
    const rows = await t.prisma.clinicMembership.findMany({
      where: { clinicId },
      orderBy: { id: 'asc' },
    });
    expect(Object.fromEntries(rows.map((r) => [r.userId, r.role]))).toEqual({
      [admin.userId]: 'ADMIN',
      [member.userId]: 'MEMBER',
    });
    expect(
      (await t.prisma.clinic.findUniqueOrThrow({ where: { id: clinicId } }))
        .name,
    ).toBe('Clínica Sonrisa');
    expect(
      await t.prisma.auditEvent.count({
        where: { action: 'clinic.member.role_change' },
      }),
    ).toBe(0);
  });

  it('Usuario no autorizado: cuenta de Google con perfil incompleto', async () => {
    await withGoogleApp(async (g, mock) => {
      const google = await googleSignInIncomplete(g, mock, uniqueEmail('g'));
      expect(
        await g.prisma.session.count({ where: { userId: google.userId } }),
      ).toBe(1);

      const res = await google.req('post', '/clinics', { name: 'Sin perfil' });

      expect(res.status).toBe(403);
      expect(res.body.code).toBe('PROFILE_INCOMPLETE');
      expect(await g.prisma.clinic.count()).toBe(0);
      expect(await g.prisma.clinicMembership.count()).toBe(0);
      // Completing the specialty unlocks it.
      await google
        .req('put', `/users/${google.userId}/profile`, {
          accountType: 'PROFESSIONAL',
          specialty: 'ENDODONTICS',
        })
        .expect(200);
      await google.req('post', '/clinics', { name: 'Con perfil' }).expect(201);
      expect(await g.prisma.clinicMembership.count()).toBe(1);
    });
  });

  it('Datos inválidos', async () => {
    const dra = await signedInUser(t);

    const cases: Array<[string, unknown]> = [
      ['vacío', { name: '' }],
      ['solo espacios', { name: '    ' }],
      ['ausente', {}],
      ['121 caracteres', { name: 'x'.repeat(121) }],
      ['no es texto', { name: 42 }],
    ];
    for (const [label, body] of cases) {
      const res = await dra.req('post', '/clinics', body);
      expect(res.status, label).toBe(400);
      expect(res.body.code).toBe('VALIDATION_FAILED');
      expect(Object.keys(res.body.fields), label).toEqual(['name']);
    }
    // One error per offending field.
    const both = await dra.req('post', '/clinics', { name: '', rut: '1-9' });
    expect(Object.keys(both.body.fields).sort()).toEqual(['name', 'rut']);
    expect(await t.prisma.clinic.count()).toBe(0);
    expect(await t.prisma.clinicMembership.count()).toBe(0);

    // The boundary is inclusive: exactly 120 characters is fine.
    const edge = await dra
      .req('post', '/clinics', { name: ` ${'x'.repeat(120)} ` })
      .expect(201);
    expect(edge.body.clinic.name).toHaveLength(120);
    // Same rules when editing.
    const tooLong = await dra.req('patch', `/clinics/${edge.body.clinic.id}`, {
      name: 'y'.repeat(121),
    });
    expect(tooLong.status).toBe(400);
    expect(Object.keys(tooLong.body.fields)).toEqual(['name']);
    await dra.req('patch', `/clinics/${edge.body.clinic.id}`, {}).expect(400);
  });
});

export type { Actor };
