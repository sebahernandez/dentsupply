import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createTestApp,
  resetDatabase,
  uniqueEmail,
  type TestApp,
} from '../support/app.js';
import {
  addMember,
  createClinic,
  inviteByEmail,
  signedInUser,
  type Actor,
} from '../support/clinics.js';

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const GHOST = '3f1b2a54-62a4-4b5f-9c07-7d3b9f6c2e11';

describe('HU-015 Privacidad', () => {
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

  /** A (MEMBER) and B (ADMIN) of the same clinic. */
  async function clinicWithAB() {
    const a = await signedInUser(t, { name: 'Dra. A' });
    const b = await signedInUser(t, { name: 'Dr. B' });
    const clinicId = await createClinic(b, {
      name: 'Clínica Privada',
      rut: '12345678-5',
    });
    await addMember(t, b, clinicId, a);
    return { a, b, clinicId };
  }

  it('Titular accede a sus recursos', async () => {
    const { a } = await clinicWithAB();
    await t
      .http()
      .post('/auth/login')
      .send({ email: a.email, password: a.password })
      .expect(200);

    const own = await a.req('get', `/users/${a.userId}/profile`).expect(200);
    expect(own.body.user.id).toBe(a.userId);
    const sessions = await a.req('get', '/sessions').expect(200);
    const rows = await t.prisma.session.findMany({
      where: { userId: a.userId },
    });
    expect(
      sessions.body.sessions.map((s: { id: string }) => s.id).sort(),
    ).toEqual(rows.map((r) => r.id).sort());
    const other = sessions.body.sessions.find(
      (s: { current: boolean }) => !s.current,
    );
    await a.req('delete', `/sessions/${other.id}`).expect(204);
  });

  it('Acceso a un recurso ajeno', async () => {
    const { a, b } = await clinicWithAB();
    const aSession = await t.prisma.session.findFirstOrThrow({
      where: { userId: a.userId },
    });

    const results = {
      profile: await b.req('get', `/users/${a.userId}/profile`),
      profileGhost: await b.req('get', `/users/${GHOST}/profile`),
      edit: await b.req('put', `/users/${a.userId}/profile`, {
        name: 'Hacked',
      }),
      editGhost: await b.req('put', `/users/${GHOST}/profile`, {
        name: 'Hacked',
      }),
      session: await b.req('delete', `/sessions/${aSession.id}`),
      sessionGhost: await b.req('delete', `/sessions/${GHOST}`),
    };

    for (const res of Object.values(results)) expect(res.status).toBe(404);
    // Identical to a nonexistent resource, even though B is the clinic ADMIN.
    expect(results.profile.body).toEqual(results.profileGhost.body);
    expect(results.edit.body).toEqual(results.editGhost.body);
    expect(results.session.body).toEqual(results.sessionGhost.body);
    expect(
      (await t.prisma.user.findUniqueOrThrow({ where: { id: a.userId } })).name,
    ).toBe('Dra. A');
    expect(await t.prisma.session.count({ where: { id: aSession.id } })).toBe(
      1,
    );
  });

  it('Listados filtrados por titular', async () => {
    const { a, b } = await clinicWithAB();
    await t
      .http()
      .post('/auth/login')
      .send({ email: a.email, password: a.password })
      .expect(200);
    const mineB = await t.prisma.session.findMany({
      where: { userId: b.userId },
    });

    // Filters and parameters cannot widen the result.
    for (const query of [
      '',
      `?userId=${a.userId}`,
      `?ownerId=${a.userId}&all=true`,
      '?limit=1000&scope=clinic',
      `?clinicId=${GHOST}`,
    ]) {
      const res = await b.req('get', `/sessions${query}`).expect(200);
      const ids = res.body.sessions.map((s: { id: string }) => s.id).sort();
      expect(ids, query).toEqual(mineB.map((s) => s.id).sort());
    }
  });

  it('Contenido del panel de clínica', async () => {
    const { a, b, clinicId } = await clinicWithAB();
    const invitee = uniqueEmail('pend');
    await inviteByEmail(t, b, clinicId, invitee, 'MEMBER');

    const members = await b
      .req('get', `/clinics/${clinicId}/members`)
      .expect(200);
    const invitations = await b
      .req('get', `/clinics/${clinicId}/invitations`)
      .expect(200);
    const clinic = await b.req('get', `/clinics/${clinicId}`).expect(200);

    // Exact keys: an allowlist, so a new column can never leak by accident.
    expect(members.body.members).toHaveLength(2);
    for (const member of members.body.members) {
      expect(Object.keys(member).sort()).toEqual(
        ['email', 'id', 'joinedAt', 'name', 'role', 'specialty'].sort(),
      );
    }
    const byName = Object.fromEntries(
      members.body.members.map((m: { name: string }) => [m.name, m]),
    );
    expect(byName['Dra. A']).toMatchObject({
      email: a.email,
      specialty: 'ORTHODONTICS',
      role: 'MEMBER',
    });
    expect(byName['Dr. B'].role).toBe('ADMIN');
    expect(invitations.body.invitations).toHaveLength(1);
    expect(Object.keys(invitations.body.invitations[0]).sort()).toEqual(
      ['createdAt', 'email', 'expiresAt', 'id', 'role', 'status'].sort(),
    );
    expect(invitations.body.invitations[0]).toMatchObject({
      email: invitee,
      status: 'PENDING',
    });
    expect(Object.keys(clinic.body.clinic).sort()).toEqual(
      ['createdAt', 'id', 'name', 'role', 'rut'].sort(),
    );
    expect(Object.keys(clinic.body)).toEqual(['clinic']);
    expect(Object.keys(members.body)).toEqual(['members']);
    // No activity metrics anywhere in the panel.
    const text = JSON.stringify([members.body, invitations.body, clinic.body]);
    for (const forbidden of [
      /last/i,
      /login/i,
      /session/i,
      /search/i,
      /count/i,
      /activity/i,
      /document/i,
      /rfq/i,
    ]) {
      expect(text).not.toMatch(forbidden);
    }
    // A plain MEMBER sees the same member fields and no invitations.
    const asMember = await a
      .req('get', `/clinics/${clinicId}/members`)
      .expect(200);
    expect(Object.keys(asMember.body.members[0]).sort()).toEqual(
      ['email', 'id', 'joinedAt', 'name', 'role', 'specialty'].sort(),
    );
    await a.req('get', `/clinics/${clinicId}/invitations`).expect(403);
  });

  it('Identificadores no adivinables', async () => {
    const { a, b, clinicId } = await clinicWithAB();
    const second = await createClinic(b, { name: 'Segunda' });
    const { invitationId } = await inviteByEmail(t, b, clinicId, uniqueEmail());
    const sessions = await a.req('get', '/sessions').expect(200);
    const members = await b
      .req('get', `/clinics/${clinicId}/members`)
      .expect(200);
    const ids = [
      a.userId,
      b.userId,
      clinicId,
      second,
      invitationId,
      ...sessions.body.sessions.map((s: { id: string }) => s.id),
      ...members.body.members.map((m: { id: string }) => m.id),
    ];
    for (const id of ids) expect(id).toMatch(UUID_V4);
    expect(new Set(ids).size).toBe(ids.length);
    // Not sequential: two consecutive clinics share no numeric ordering.
    expect(Number.isNaN(Number(clinicId))).toBe(true);
    expect(
      Math.abs(
        parseInt(clinicId.slice(0, 8), 16) - parseInt(second.slice(0, 8), 16),
      ),
    ).toBeGreaterThan(1);
  });

  it('Logs y auditoría sin contenido privado', async () => {
    const admin = await signedInUser(t, { name: 'Nombre Secreto Admin' });
    const member: Actor = await signedInUser(t, {
      name: 'Nombre Secreto Miembro',
    });
    const clinicId = await createClinic(admin, {
      name: 'Nombre Clínica Confidencial',
      rut: '76354771-K',
    });
    const inviteeEmail = uniqueEmail('confidencial');
    const { token } = await inviteByEmail(t, admin, clinicId, inviteeEmail);
    const memberId = await addMember(t, admin, clinicId, member);
    await admin
      .req('patch', `/clinics/${clinicId}`, {
        name: 'Nuevo Nombre Confidencial',
        rut: '12345678-5',
      })
      .expect(200);
    await admin
      .req('put', `/users/${admin.userId}/profile`, {
        name: 'Otro Nombre Secreto',
      })
      .expect(200);
    await admin
      .req('patch', `/clinics/${clinicId}/members/${memberId}`, {
        role: 'ADMIN',
      })
      .expect(200);
    await admin
      .req('delete', `/clinics/${clinicId}/members/${memberId}`)
      .expect(204);
    await admin.req('post', '/sessions/revoke-others').expect(200);

    const events = await t.prisma.auditEvent.findMany();
    expect(events.length).toBeGreaterThan(5);
    const dump = JSON.stringify(events);
    for (const secret of [
      'Nombre Secreto',
      'Confidencial',
      '76354771',
      '12345678',
      inviteeEmail,
      admin.email,
      member.email,
      token,
      admin.cookie,
      admin.password,
    ]) {
      expect(dump, secret).not.toContain(secret);
    }
    // Only identifiers, roles and field names appear in metadata.
    const allowed = new Set([
      'memberId',
      'invitationId',
      'role',
      'from',
      'to',
      'fields',
      'revoked',
      'template',
    ]);
    for (const event of events) {
      for (const key of Object.keys(event.metadata as object)) {
        expect(allowed.has(key), `${event.action}.${key}`).toBe(true);
      }
    }
  });
});
