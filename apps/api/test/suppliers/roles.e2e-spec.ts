import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  IngestionService,
  PrismaAuditLog,
  PrismaCatalogStore,
} from '@dentsupply/catalog';
import {
  createTestApp,
  registrationBody,
  resetDatabase,
  uniqueEmail,
  type TestApp,
} from '../support/app.js';
import { InMemoryFeed, feedItem } from '../support/catalog.js';
import { actorFrom, signedInUser, type Actor } from '../support/clinics.js';
import { DAY_MS } from '../support/clock.js';
import {
  addSupplierMember,
  createPrivateSource,
  createSupplier,
  inviteToSupplier,
  supplierUser,
} from '../support/suppliers.js';
import { login } from '../support/app.js';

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

interface World {
  supplierId: string;
  owner: Actor;
  manager: Actor;
  viewer: Actor;
  ownerMemberId: string;
  managerMemberId: string;
  viewerMemberId: string;
}

async function world(): Promise<World> {
  const owner = await supplierUser(t, 'Dueña');
  const manager = await supplierUser(t, 'Gestora');
  const viewer = await supplierUser(t, 'Lector');
  const { supplierId, ownerMembershipId } = await createSupplier(t, owner);
  return {
    supplierId,
    owner,
    manager,
    viewer,
    ownerMemberId: ownerMembershipId,
    managerMemberId: await addSupplierMember(t, supplierId, manager, 'MANAGER'),
    viewerMemberId: await addSupplierMember(t, supplierId, viewer, 'VIEWER'),
  };
}

describe('HU-041 Roles proveedor', () => {
  it('Permisos por rol', async () => {
    const w = await world();
    const { sourceId } = await createPrivateSource(t, w.supplierId);
    const base = `/suppliers/${w.supplierId}`;
    const inviteBody = { email: uniqueEmail('nuevo'), role: 'VIEWER' };

    type Case = [string, string, string, unknown, boolean, boolean, boolean];
    // method, label, path, body, OWNER allowed, MANAGER allowed, VIEWER allowed
    const matrix: Case[] = [
      ['get', 'panel', `${base}/overview`, undefined, true, true, true],
      [
        'get',
        'estado de la suscripción',
        `${base}/subscription`,
        undefined,
        true,
        true,
        true,
      ],
      ['get', 'integraciones', `${base}/sources`, undefined, true, true, true],
      ['get', 'miembros', `${base}/members`, undefined, true, false, false],
      [
        'get',
        'invitaciones',
        `${base}/invitations`,
        undefined,
        true,
        false,
        false,
      ],
      [
        'post',
        'invitar',
        `${base}/invitations`,
        inviteBody,
        true,
        false,
        false,
      ],
      [
        'patch',
        'cambiar rol',
        `${base}/members/${w.viewerMemberId}`,
        { role: 'VIEWER' },
        true,
        false,
        false,
      ],
      [
        'post',
        'desconectar',
        `${base}/sources/${sourceId}/disconnect`,
        undefined,
        true,
        true,
        false,
      ],
    ];
    const asRole: Array<[string, Actor, number]> = [
      ['OWNER', w.owner, 4],
      ['MANAGER', w.manager, 5],
      ['VIEWER', w.viewer, 6],
    ];
    // Run the destructive "desconectar" last so everything else sees the source.
    matrix.sort(
      (a, b) => Number(a[1] === 'desconectar') - Number(b[1] === 'desconectar'),
    );
    for (const [role, actor, column] of asRole) {
      for (const row of matrix) {
        if (row[1] === 'desconectar' && role === 'OWNER') continue; // MANAGER covers it below
        const allowed = row[column] as boolean;
        const res = await actor.req(row[0] as 'get', row[2], row[3]);
        if (allowed) {
          expect(res.status, `${role} ${row[1]}`).toBeLessThan(300);
        } else {
          expect(res.status, `${role} ${row[1]}`).toBe(403);
          expect(res.body.code).toBe('SUPPLIER_PERMISSION_DENIED');
        }
      }
    }
    // The OWNER also disconnects (checked on a fresh source).
    const second = await createPrivateSource(t, w.supplierId, { name: 'Otra' });
    await w.owner
      .req('post', `${base}/sources/${second.sourceId}/disconnect`)
      .expect(200);

    // Only the OWNER sees the subscription history and the members.
    expect(
      (await w.owner.req('get', `${base}/subscription`)).body.periods,
    ).toHaveLength(1);
    expect(
      (await w.manager.req('get', `${base}/subscription`)).body.periods,
    ).toBeNull();
    expect(
      (await w.viewer.req('get', `${base}/overview`)).body.members,
    ).toBeNull();
    // Nothing a refused role tried changed anything.
    expect(await t.prisma.supplierInvitation.count()).toBe(1);
    expect(
      (
        await t.prisma.supplierMembership.findUniqueOrThrow({
          where: { id: w.viewerMemberId },
        })
      ).role,
    ).toBe('VIEWER');
  });

  it('Permisos por rol: una cuenta PROFESSIONAL y una sin sesión no entran', async () => {
    const w = await world();
    const professional = await signedInUser(t);
    const res = await professional
      .req('get', `/suppliers/${w.supplierId}/overview`)
      .expect(403);
    expect(res.body.code).toBe('ACCOUNT_TYPE_NOT_ALLOWED');
    await t.http().get(`/suppliers/${w.supplierId}/overview`).expect(401);
  });

  describe('Invitar a un miembro', () => {
    it('Invitar a un miembro', async () => {
      const w = await world();
      const invitee = await supplierUser(t, 'Invitada');
      const sentAt = t.clock.now().getTime();
      const res = await w.owner
        .req('post', `/suppliers/${w.supplierId}/invitations`, {
          email: invitee.email.toUpperCase(),
          role: 'MANAGER',
        })
        .expect(202);
      expect(res.body.invitation).toMatchObject({
        email: invitee.email,
        role: 'MANAGER',
        status: 'PENDING',
      });
      // Valid for 7 days.
      const row = await t.prisma.supplierInvitation.findUniqueOrThrow({
        where: { id: res.body.invitation.id },
      });
      expect(row.expiresAt.getTime() - sentAt).toBeGreaterThan(
        7 * DAY_MS - 5_000,
      );
      expect(row.expiresAt.getTime() - sentAt).toBeLessThan(7 * DAY_MS + 5_000);
      // Only the hash of the link token is stored.
      const mail = t.mailer.last(invitee.email)!;
      const token = new URL(
        mail.text.match(/https?:\/\/\S+/)![0],
      ).searchParams.get('token')!;
      expect(JSON.stringify(row)).not.toContain(token);
      expect(mail.text).toContain('7 días');

      // The response is the same whether or not an account exists.
      const ghost = await w.owner
        .req('post', `/suppliers/${w.supplierId}/invitations`, {
          email: uniqueEmail('sin-cuenta'),
          role: 'MANAGER',
        })
        .expect(202);
      expect(Object.keys(ghost.body.invitation).sort()).toEqual(
        Object.keys(res.body.invitation).sort(),
      );

      // The right account accepts and becomes a member with that role.
      const accepted = await invitee
        .req('post', '/supplier-invitations/accept', { token })
        .expect(200);
      expect(accepted.body).toEqual({
        supplierId: w.supplierId,
        role: 'MANAGER',
      });
      const membership = await t.prisma.supplierMembership.findUniqueOrThrow({
        where: { userId: invitee.userId },
      });
      expect(membership).toMatchObject({
        supplierId: w.supplierId,
        role: 'MANAGER',
      });
      // Single use.
      const again = await invitee
        .req('post', '/supplier-invitations/accept', { token })
        .expect(400);
      expect(again.body.code).toBe('INVALID_INVITATION');
      // Member of the supplier now: the new role applies from the next request.
      await invitee
        .req('get', `/suppliers/${w.supplierId}/overview`)
        .expect(200);
    });

    it('Invitar a un miembro: el enlace vence a los 7 días', async () => {
      const w = await world();
      const invitee = await supplierUser(t, 'Tardía');
      const { token } = await inviteToSupplier(
        t,
        w.owner,
        w.supplierId,
        invitee.email,
      );
      const lookup = await t
        .http()
        .post('/supplier-invitations/lookup')
        .send({ token });
      expect(lookup.body).toMatchObject({ valid: true, role: 'VIEWER' });
      t.clock.advance(7 * DAY_MS + 60_000);
      expect(
        (await t.http().post('/supplier-invitations/lookup').send({ token }))
          .body,
      ).toEqual({ valid: false });
      const res = await invitee
        .req('post', '/supplier-invitations/accept', { token })
        .expect(400);
      expect(res.body.code).toBe('INVALID_INVITATION');
      expect(
        await t.prisma.supplierMembership.count({
          where: { userId: invitee.userId },
        }),
      ).toBe(0);
    });

    it('Invitar a un miembro: solo la cuenta con ese email, verificada y de proveedor', async () => {
      const w = await world();
      const invitee = await supplierUser(t, 'Invitada');
      const stranger = await supplierUser(t, 'Intrusa');
      const professional = await signedInUser(t);
      const { token, invitationId } = await inviteToSupplier(
        t,
        w.owner,
        w.supplierId,
        invitee.email,
      );
      const wrong = await stranger
        .req('post', '/supplier-invitations/accept', { token })
        .expect(403);
      expect(wrong.body.code).toBe('INVITATION_EMAIL_MISMATCH');
      await stranger
        .req('post', '/supplier-invitations/reject', { token })
        .expect(403);
      const asProfessional = await professional
        .req('post', '/supplier-invitations/accept', { token })
        .expect(403);
      expect(asProfessional.body).toMatchObject({
        code: 'ACCOUNT_TYPE_NOT_ALLOWED',
        message: 'Solo las cuentas de proveedor pueden unirse a un proveedor.',
      });
      expect(
        (
          await t.prisma.supplierInvitation.findUniqueOrThrow({
            where: { id: invitationId },
          })
        ).status,
      ).toBe('PENDING');
      // The account whose email was NOT verified at the time cannot use it.
      await t.prisma.user.update({
        where: { id: invitee.userId },
        data: { emailVerified: false },
      });
      await invitee
        .req('post', '/supplier-invitations/accept', { token })
        .expect(403);
      await t.prisma.user.update({
        where: { id: invitee.userId },
        data: { emailVerified: true },
      });
      await invitee
        .req('post', '/supplier-invitations/accept', { token })
        .expect(200);
    });

    it('Invitar a un miembro: un invitado sin cuenta se registra como proveedor y acepta', async () => {
      const w = await world();
      const email = uniqueEmail('futuro');
      const { token } = await inviteToSupplier(
        t,
        w.owner,
        w.supplierId,
        email,
        'VIEWER',
      );
      await t
        .http()
        .post('/auth/register')
        .send(
          registrationBody({ email, accountType: 'SUPPLIER', specialty: null }),
        )
        .expect(202);
      const user = await t.prisma.user.findUniqueOrThrow({ where: { email } });
      await t.prisma.user.update({
        where: { id: user.id },
        data: { emailVerified: true },
      });
      const cookie = await login(t, email);
      const invitee = actorFrom(
        t,
        { email, password: '', userId: user.id },
        cookie,
        'Futuro',
      );
      await invitee
        .req('post', '/supplier-invitations/accept', { token })
        .expect(200);
    });

    it('Invitar a un miembro: una cuenta que ya tiene proveedor no acepta y la invitación sigue pendiente', async () => {
      const w = await world();
      const busy = await supplierUser(t, 'Con Proveedor');
      await createSupplier(t, busy, { name: 'Otro Proveedor' });
      const { token, invitationId } = await inviteToSupplier(
        t,
        w.owner,
        w.supplierId,
        busy.email,
      );
      const res = await busy
        .req('post', '/supplier-invitations/accept', { token })
        .expect(409);
      expect(res.body.code).toBe('ALREADY_SUPPLIER_MEMBER');
      expect(
        (
          await t.prisma.supplierInvitation.findUniqueOrThrow({
            where: { id: invitationId },
          })
        ).status,
      ).toBe('PENDING');
      expect(
        await t.prisma.supplierMembership.count({
          where: { userId: busy.userId },
        }),
      ).toBe(1);
    });

    it('Invitar a un miembro: dos aceptaciones simultáneas del mismo enlace crean una sola membresía', async () => {
      const w = await world();
      const invitee = await supplierUser(t, 'Doble Clic');
      const { token } = await inviteToSupplier(
        t,
        w.owner,
        w.supplierId,
        invitee.email,
      );
      const results = await Promise.all(
        [1, 2, 3].map(() =>
          invitee.req('post', '/supplier-invitations/accept', { token }),
        ),
      );
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      expect(
        await t.prisma.supplierMembership.count({
          where: { userId: invitee.userId },
        }),
      ).toBe(1);
    });

    it('Invitar a un miembro: invitaciones de dos proveedores aceptadas a la vez dejan un solo proveedor', async () => {
      const w = await world();
      const otherOwner = await supplierUser(t, 'Otra Dueña');
      const other = await createSupplier(t, otherOwner, { name: 'Otro SpA' });
      const invitee = await supplierUser(t, 'Solicitada por dos');
      const first = await inviteToSupplier(
        t,
        w.owner,
        w.supplierId,
        invitee.email,
      );
      const second = await inviteToSupplier(
        t,
        otherOwner,
        other.supplierId,
        invitee.email,
      );
      const results = await Promise.all([
        invitee.req('post', '/supplier-invitations/accept', {
          token: first.token,
        }),
        invitee.req('post', '/supplier-invitations/accept', {
          token: second.token,
        }),
      ]);
      expect(results.map((r) => r.status).sort((x, y) => x - y)).toEqual([
        200, 409,
      ]);
      expect(
        await t.prisma.supplierMembership.count({
          where: { userId: invitee.userId },
        }),
      ).toBe(1);
      // The loser's invitation is still pending (nothing was consumed).
      expect(
        await t.prisma.supplierInvitation.count({
          where: { status: 'PENDING' },
        }),
      ).toBe(1);
    });

    it('Invitar a un miembro: revocar, reenviar, rechazar y repetir', async () => {
      const w = await world();
      const invitee = await supplierUser(t, 'Invitada');
      const first = await inviteToSupplier(
        t,
        w.owner,
        w.supplierId,
        invitee.email,
      );
      // Inviting again replaces the link instead of duplicating the invitation.
      const second = await inviteToSupplier(
        t,
        w.owner,
        w.supplierId,
        invitee.email,
        'MANAGER',
      );
      expect(second.invitationId).toBe(first.invitationId);
      expect(await t.prisma.supplierInvitation.count()).toBe(1);
      await invitee
        .req('post', '/supplier-invitations/accept', { token: first.token })
        .expect(400);

      // Resend: only the newest link works.
      t.mailer.clear();
      await w.owner
        .req(
          'post',
          `/suppliers/${w.supplierId}/invitations/${second.invitationId}/resend`,
        )
        .expect(202);
      const resent = t.mailer.last(invitee.email)!;
      const resentToken = new URL(
        resent.text.match(/https?:\/\/\S+/)![0],
      ).searchParams.get('token')!;
      await invitee
        .req('post', '/supplier-invitations/accept', { token: second.token })
        .expect(400);

      // Revoke kills it.
      await w.owner
        .req(
          'post',
          `/suppliers/${w.supplierId}/invitations/${second.invitationId}/revoke`,
        )
        .expect(204);
      await invitee
        .req('post', '/supplier-invitations/accept', { token: resentToken })
        .expect(400);

      // The recipient can reject a live invitation; the OWNER sees it as rejected.
      const third = await inviteToSupplier(
        t,
        w.owner,
        w.supplierId,
        invitee.email,
      );
      await invitee
        .req('post', '/supplier-invitations/reject', { token: third.token })
        .expect(204);
      const list = await w.owner
        .req('get', `/suppliers/${w.supplierId}/invitations`)
        .expect(200);
      expect(
        list.body.invitations.map((i: { status: string }) => i.status),
      ).toContain('REJECTED');
    });

    it('Invitar a un miembro: quien ya es miembro no se invita de nuevo', async () => {
      const w = await world();
      const res = await w.owner
        .req('post', `/suppliers/${w.supplierId}/invitations`, {
          email: w.viewer.email,
          role: 'VIEWER',
        })
        .expect(409);
      expect(res.body.code).toBe('ALREADY_MEMBER');
    });
  });

  describe('Siempre un OWNER', () => {
    it('Siempre un OWNER', async () => {
      const w = await world();
      const base = `/suppliers/${w.supplierId}`;
      const demote = await w.owner
        .req('patch', `${base}/members/${w.ownerMemberId}`, { role: 'MANAGER' })
        .expect(409);
      expect(demote.body.code).toBe('LAST_OWNER');
      expect(
        (
          await w.owner
            .req('delete', `${base}/members/${w.ownerMemberId}`)
            .expect(409)
        ).body.code,
      ).toBe('LAST_OWNER');
      expect(
        (await w.owner.req('post', `${base}/leave`).expect(409)).body.code,
      ).toBe('LAST_OWNER');
      expect(
        (
          await t.prisma.supplierMembership.findUniqueOrThrow({
            where: { id: w.ownerMemberId },
          })
        ).role,
      ).toBe('OWNER');

      // Once another OWNER exists, the first can step down or leave.
      await w.owner
        .req('patch', `${base}/members/${w.managerMemberId}`, { role: 'OWNER' })
        .expect(200);
      await w.owner
        .req('patch', `${base}/members/${w.ownerMemberId}`, { role: 'MANAGER' })
        .expect(200);
      // The new sole OWNER is protected in turn.
      const protectedNow = await w.manager
        .req('post', `${base}/leave`)
        .expect(409);
      expect(protectedNow.body.code).toBe('LAST_OWNER');
    });

    it('Siempre un OWNER: dos OWNER que se quitan el rol a la vez no dejan el proveedor sin OWNER', async () => {
      const w = await world();
      const base = `/suppliers/${w.supplierId}`;
      await w.owner
        .req('patch', `${base}/members/${w.managerMemberId}`, { role: 'OWNER' })
        .expect(200);
      for (let round = 0; round < 3; round += 1) {
        // Reset to exactly two OWNERs.
        await t.prisma.supplierMembership.updateMany({
          where: { id: { in: [w.ownerMemberId, w.managerMemberId] } },
          data: { role: 'OWNER' },
        });
        const results = await Promise.all([
          w.owner.req('patch', `${base}/members/${w.managerMemberId}`, {
            role: 'VIEWER',
          }),
          w.manager.req('patch', `${base}/members/${w.ownerMemberId}`, {
            role: 'VIEWER',
          }),
        ]);
        // Exactly one wins. The loser is either stopped by the last-owner rule
        // (409) or, if it was demoted first, no longer holds the permission (403).
        const statuses = results.map((r) => r.status).sort((x, y) => x - y);
        expect(statuses[0]).toBe(200);
        expect([403, 409]).toContain(statuses[1]);
        expect(
          await t.prisma.supplierMembership.count({
            where: { supplierId: w.supplierId, role: 'OWNER' },
          }),
        ).toBe(1);
      }
    });

    it('Siempre un OWNER: dos OWNER que salen a la vez dejan uno', async () => {
      const w = await world();
      const base = `/suppliers/${w.supplierId}`;
      await w.owner
        .req('patch', `${base}/members/${w.managerMemberId}`, { role: 'OWNER' })
        .expect(200);
      const results = await Promise.all([
        w.owner.req('post', `${base}/leave`),
        w.manager.req('post', `${base}/leave`),
      ]);
      expect(results.map((r) => r.status).sort((x, y) => x - y)).toEqual([
        204, 409,
      ]);
      expect(
        await t.prisma.supplierMembership.count({
          where: { supplierId: w.supplierId, role: 'OWNER' },
        }),
      ).toBe(1);
    });

    it('Siempre un OWNER: un OWNER quita a otro OWNER y se queda el único', async () => {
      const w = await world();
      const base = `/suppliers/${w.supplierId}`;
      await w.owner
        .req('patch', `${base}/members/${w.managerMemberId}`, { role: 'OWNER' })
        .expect(200);
      await w.owner
        .req('delete', `${base}/members/${w.managerMemberId}`)
        .expect(204);
      const last = await w.owner
        .req('delete', `${base}/members/${w.ownerMemberId}`)
        .expect(409);
      expect(last.body.code).toBe('LAST_OWNER');
    });
  });

  describe('Quitar a un miembro', () => {
    it('Quitar a un miembro: el cambio aplica desde la siguiente solicitud y se audita', async () => {
      const w = await world();
      const base = `/suppliers/${w.supplierId}`;
      // The manager can disconnect now...
      const { sourceId } = await createPrivateSource(t, w.supplierId);
      const second = await createPrivateSource(t, w.supplierId, {
        name: 'Otra',
      });
      await w.manager
        .req('post', `${base}/sources/${sourceId}/disconnect`)
        .expect(200);
      // ...is demoted, and the SAME session loses the permission at once.
      await w.owner
        .req('patch', `${base}/members/${w.managerMemberId}`, {
          role: 'VIEWER',
        })
        .expect(200);
      const denied = await w.manager
        .req('post', `${base}/sources/${second.sourceId}/disconnect`)
        .expect(403);
      expect(denied.body.code).toBe('SUPPLIER_PERMISSION_DENIED');
      await w.manager.req('get', `${base}/overview`).expect(200);

      // Removed: the supplier looks nonexistent to that session from now on.
      await w.owner
        .req('delete', `${base}/members/${w.managerMemberId}`)
        .expect(204);
      await w.manager.req('get', `${base}/overview`).expect(404);
      await w.manager.req('get', '/me').expect(200); // the account itself lives on
      const mine = await w.manager.req('get', '/me/supplier').expect(200);
      expect(mine.body.supplier).toBeNull();

      const events = await t.prisma.auditEvent.findMany({
        where: { action: { startsWith: 'supplier.member.' } },
        orderBy: { createdAt: 'asc' },
      });
      expect(events.map((e) => e.action)).toEqual([
        'supplier.member.role_change',
        'supplier.member.remove',
      ]);
      expect(events[0]).toMatchObject({
        actorUserId: w.owner.userId,
        targetId: w.supplierId,
      });
      expect(events[0]!.metadata).toMatchObject({
        from: 'MANAGER',
        to: 'VIEWER',
      });
      // The removed account can join a supplier again (with a new invitation).
      const { token } = await inviteToSupplier(
        t,
        w.owner,
        w.supplierId,
        w.manager.email,
        'VIEWER',
      );
      await w.manager
        .req('post', '/supplier-invitations/accept', { token })
        .expect(200);
    });

    it('Quitar a un miembro: un miembro sin rol OWNER no puede quitar ni cambiar roles', async () => {
      const w = await world();
      const base = `/suppliers/${w.supplierId}`;
      await w.manager
        .req('delete', `${base}/members/${w.viewerMemberId}`)
        .expect(403);
      await w.viewer
        .req('patch', `${base}/members/${w.ownerMemberId}`, { role: 'VIEWER' })
        .expect(403);
      expect(await t.prisma.supplierMembership.count()).toBe(3);
    });

    it('Quitar a un miembro: cualquier miembro puede salir y conserva su cuenta', async () => {
      const w = await world();
      await w.viewer
        .req('post', `/suppliers/${w.supplierId}/leave`)
        .expect(204);
      expect(
        await t.prisma.supplierMembership.count({
          where: { userId: w.viewer.userId },
        }),
      ).toBe(0);
      await w.viewer.req('get', '/me').expect(200);
    });
  });

  describe('Aislamiento entre proveedores', () => {
    it('Aislamiento entre proveedores', async () => {
      const a = await world();
      const bOwner = await supplierUser(t, 'Dueño B');
      const b = await createSupplier(t, bOwner, { name: 'Proveedor B SpA' });
      const bSource = await createPrivateSource(t, b.supplierId, {
        name: 'Tienda B',
      });
      const bMemberId = b.ownerMembershipId;
      const bInvite = await inviteToSupplier(
        t,
        bOwner,
        b.supplierId,
        uniqueEmail('b'),
      );
      const ghostId = '00000000-0000-4000-8000-000000000000';

      type Attack = [string, string, unknown?];
      const attacks = (
        supplierId: string,
        ids: { member: string; source: string; invitation: string },
      ): Attack[] => [
        ['get', `/suppliers/${supplierId}/overview`],
        ['get', `/suppliers/${supplierId}/subscription`],
        ['get', `/suppliers/${supplierId}/sources`],
        ['get', `/suppliers/${supplierId}/members`],
        ['get', `/suppliers/${supplierId}/invitations`],
        ['post', `/suppliers/${supplierId}/leave`],
        [
          'patch',
          `/suppliers/${supplierId}/members/${ids.member}`,
          { role: 'VIEWER' },
        ],
        ['delete', `/suppliers/${supplierId}/members/${ids.member}`],
        ['post', `/suppliers/${supplierId}/sources/${ids.source}/disconnect`],
        [
          'post',
          `/suppliers/${supplierId}/invitations`,
          { email: 'x@example.test', role: 'OWNER' },
        ],
        [
          'post',
          `/suppliers/${supplierId}/invitations/${ids.invitation}/revoke`,
        ],
        [
          'post',
          `/suppliers/${supplierId}/invitations/${ids.invitation}/resend`,
        ],
      ];
      // A's OWNER against B's supplier id (real) and against a nonexistent one.
      const real = attacks(b.supplierId, {
        member: bMemberId,
        source: bSource.sourceId,
        invitation: bInvite.invitationId,
      });
      const missing = attacks(ghostId, {
        member: ghostId,
        source: ghostId,
        invitation: ghostId,
      });
      for (let i = 0; i < real.length; i += 1) {
        const [method, path, body] = real[i]!;
        const [, missingPath, missingBody] = missing[i]!;
        const attack = await a.owner.req(method as 'get', path, body);
        const nothing = await a.owner.req(
          method as 'get',
          missingPath,
          missingBody,
        );
        expect(attack.status, `${method} ${path}`).toBe(404);
        expect(nothing.status).toBe(404);
        expect(attack.body, `${method} ${path}`).toEqual(nothing.body);
        expect(JSON.stringify(attack.body)).not.toContain('Proveedor B');
      }
      // A's own supplier id with B's resource ids: also a plain 404.
      const mixed = attacks(a.supplierId, {
        member: bMemberId,
        source: bSource.sourceId,
        invitation: bInvite.invitationId,
      }).filter(
        ([method, path]) =>
          (/members\/|sources\/|invitations\//.test(path) &&
            method !== 'post') ||
          /disconnect|revoke|resend/.test(path),
      );
      for (const [method, path, body] of mixed) {
        const res = await a.owner.req(method as 'get', path, body);
        expect(res.status, `${method} ${path}`).toBe(404);
      }
      // Nothing of B changed.
      expect(
        await t.prisma.supplierMembership.count({
          where: { supplierId: b.supplierId },
        }),
      ).toBe(1);
      expect(
        (
          await t.prisma.source.findUniqueOrThrow({
            where: { id: bSource.sourceId },
          })
        ).status,
      ).toBe('ACTIVE');
      expect(
        await t.prisma.sourceCredential.count({
          where: { sourceId: bSource.sourceId },
        }),
      ).toBe(1);
      expect(
        (
          await t.prisma.supplierInvitation.findUniqueOrThrow({
            where: { id: bInvite.invitationId },
          })
        ).status,
      ).toBe('PENDING');
    });
  });

  describe('Credenciales de la empresa, no de la persona', () => {
    it('Credenciales de la empresa, no de la persona', async () => {
      const w = await world();
      const { sourceId, credentialId } = await createPrivateSource(
        t,
        w.supplierId,
      );
      const ingestion = new IngestionService({
        store: new PrismaCatalogStore(t.prisma),
        audit: new PrismaAuditLog(t.prisma),
        clock: t.clock,
      });
      const items = [feedItem({ id: 'p-1', title: 'Resina A2' })];
      await ingestion.runSync(sourceId, new InMemoryFeed(items));

      // The MANAGER who "connected" it is removed from the supplier.
      await w.owner
        .req(
          'delete',
          `/suppliers/${w.supplierId}/members/${w.managerMemberId}`,
        )
        .expect(204);

      // The integration keeps working: same credentials, still ACTIVE, still syncing.
      const source = await t.prisma.source.findUniqueOrThrow({
        where: { id: sourceId },
      });
      expect(source.status).toBe('ACTIVE');
      expect(
        await t.prisma.sourceCredential.findUnique({
          where: { id: credentialId },
        }),
      ).not.toBeNull();
      await ingestion.runSync(sourceId, new InMemoryFeed(items));
      expect(
        (await t.prisma.publication.findFirstOrThrow({ where: { sourceId } }))
          .status,
      ).toBe('ACTIVE');
      // The credentials hang off the source (hence the supplier): no user column at all.
      const columns = await t.prisma.$queryRaw<{ column_name: string }[]>`
        SELECT column_name FROM information_schema.columns
        WHERE table_name = 'source_credentials'`;
      expect(columns.map((c) => c.column_name).sort()).toEqual([
        'ciphertext',
        'createdAt',
        'id',
        'keyVersion',
        'sourceId',
        'updatedAt',
      ]);
      // And any remaining member can still manage it.
      await w.owner
        .req('get', `/suppliers/${w.supplierId}/sources`)
        .expect(200);
    });
  });

  describe('Revocar credenciales', () => {
    it('Revocar credenciales', async () => {
      const w = await world();
      const { sourceId, credentialId } = await createPrivateSource(
        t,
        w.supplierId,
        {
          kind: 'SHOPIFY',
        },
      );
      const ingestion = new IngestionService({
        store: new PrismaCatalogStore(t.prisma),
        audit: new PrismaAuditLog(t.prisma),
        clock: t.clock,
      });
      const items = [
        feedItem({ id: 'p-1', title: 'Resina A2' }),
        feedItem({ id: 'p-2', title: 'Resina A3' }),
      ];
      await ingestion.runSync(sourceId, new InMemoryFeed(items));

      // A VIEWER cannot.
      await w.viewer
        .req(
          'post',
          `/suppliers/${w.supplierId}/sources/${sourceId}/disconnect`,
        )
        .expect(403);
      expect(
        await t.prisma.sourceCredential.count({ where: { id: credentialId } }),
      ).toBe(1);

      // A MANAGER can.
      const res = await w.manager
        .req(
          'post',
          `/suppliers/${w.supplierId}/sources/${sourceId}/disconnect`,
        )
        .expect(200);
      expect(res.body).toMatchObject({
        source: { id: sourceId, status: 'REVOKED' },
        credentialsDeleted: true,
        revocation: { instructionsKey: 'REVOKE_SHOPIFY_APP' },
      });
      expect(res.body.revocation.instructions).toContain('Shopify');
      // Never the credentials themselves.
      expect(JSON.stringify(res.body)).not.toContain(
        'opaque-encrypted-payload',
      );

      // Gone immediately; the source is REVOKED; the publications are historic.
      expect(
        await t.prisma.sourceCredential.count({ where: { id: credentialId } }),
      ).toBe(0);
      expect(
        (await t.prisma.source.findUniqueOrThrow({ where: { id: sourceId } }))
          .status,
      ).toBe('REVOKED');
      const statuses = (
        await t.prisma.publication.findMany({ where: { sourceId } })
      ).map((p) => p.status);
      expect(statuses).toEqual(['NOT_CURRENT', 'NOT_CURRENT']);
      const audit = await t.prisma.auditEvent.findFirstOrThrow({
        where: { action: 'supplier.integration.disconnect' },
      });
      expect(audit).toMatchObject({
        actorUserId: w.manager.userId,
        targetId: sourceId,
      });

      // Idempotent, and a later reconciliation cannot bring them back.
      await w.owner
        .req(
          'post',
          `/suppliers/${w.supplierId}/sources/${sourceId}/disconnect`,
        )
        .expect(200);
      await ingestion.runSync(sourceId, new InMemoryFeed(items));
      expect(
        (await t.prisma.publication.findMany({ where: { sourceId } })).map(
          (p) => p.status,
        ),
      ).toEqual(['NOT_CURRENT', 'NOT_CURRENT']);
    });

    it('Revocar credenciales: WooCommerce indica sus propios pasos y las fuentes públicas no se desconectan', async () => {
      const w = await world();
      const woo = await createPrivateSource(t, w.supplierId, {
        kind: 'WOOCOMMERCE',
      });
      const pub = await t.prisma.source.create({
        data: {
          supplierId: w.supplierId,
          name: 'Sitio público',
          kind: 'PUBLIC',
        },
      });
      const res = await w.owner
        .req(
          'post',
          `/suppliers/${w.supplierId}/sources/${woo.sourceId}/disconnect`,
        )
        .expect(200);
      expect(res.body.revocation.instructionsKey).toBe(
        'REVOKE_WOOCOMMERCE_KEYS',
      );
      expect(res.body.revocation.instructions).toContain('WooCommerce');
      const refused = await w.owner
        .req('post', `/suppliers/${w.supplierId}/sources/${pub.id}/disconnect`)
        .expect(409);
      expect(refused.body.code).toBe('NOT_A_PRIVATE_INTEGRATION');
      expect(
        (await t.prisma.source.findUniqueOrThrow({ where: { id: pub.id } }))
          .status,
      ).toBe('ACTIVE');
    });
  });
});
