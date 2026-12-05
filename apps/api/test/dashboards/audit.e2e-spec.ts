import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { findSensitiveMetadata } from '@dentsupply/catalog';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import { DAY_MS } from '../support/clock.js';
import { requestBody, supplierUser } from '../support/suppliers.js';
import { dashboardWorld, type DashboardWorld } from './support.js';

let t: TestApp;
let w: DashboardWorld;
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
  w = await dashboardWorld(t);
});

const event = (data: {
  action: string;
  actorUserId?: string | null;
  targetType?: string;
  targetId?: string;
  createdAt?: Date;
  metadata?: object;
}) =>
  t.prisma.auditEvent.create({
    data: {
      result: 'success',
      metadata: {},
      ...data,
    } as never,
  });

describe('HU-059 Auditoría inmutable', () => {
  it('rechaza UPDATE y DELETE sobre audit_events', async () => {
    const row = await event({
      action: 'source.paused',
      actorUserId: w.admin.userId,
    });
    await expect(
      t.prisma.$executeRawUnsafe(
        `UPDATE audit_events SET action = 'x' WHERE id = '${row.id}'`,
      ),
    ).rejects.toThrow();
    await expect(
      t.prisma.$executeRawUnsafe(
        `UPDATE audit_events SET "actorUserId" = NULL, action = 'x' WHERE id = '${row.id}'`,
      ),
    ).rejects.toThrow();
    await expect(
      t.prisma.$executeRawUnsafe(
        `DELETE FROM audit_events WHERE id = '${row.id}'`,
      ),
    ).rejects.toThrow();
    const same = await t.prisma.auditEvent.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(same.action).toBe('source.paused');
  });

  it('permite solo que el actor pase a NULL (borrado de la cuenta del actor)', async () => {
    const actor = await supplierUser(t, 'Se va');
    const row = await event({
      action: 'supplier.member.leave',
      actorUserId: actor.userId,
    });
    await t.prisma.user.delete({ where: { id: actor.userId } });
    const after = await t.prisma.auditEvent.findUniqueOrThrow({
      where: { id: row.id },
    });
    expect(after.actorUserId).toBeNull();
    expect(after.action).toBe('supplier.member.leave');
  });
});

describe('HU-059 Lectura de la plataforma', () => {
  it('solo muestra acciones de la lista permitida y filtra por acción, objetivo y fecha', async () => {
    await event({
      action: 'source.paused',
      actorUserId: w.admin.userId,
      targetType: 'source',
      targetId: 'A',
    });
    await event({
      action: 'supplier_request.approve',
      actorUserId: w.admin.userId,
      targetType: 'supplier_request',
      targetId: 'B',
    });
    await event({
      action: 'list.create',
      actorUserId: w.owner.userId,
      targetType: 'list',
      targetId: 'C',
    });
    await event({
      action: 'search.history.clear',
      actorUserId: w.owner.userId,
    });
    await event({
      action: 'source.revoked',
      targetType: 'source',
      targetId: 'A',
      createdAt: new Date(t.clock.now().getTime() - 40 * DAY_MS),
    });
    const all = await w.admin.req('get', '/platform/audit').expect(200);
    const actions = all.body.events.map((e: { action: string }) => e.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'source.paused',
        'supplier_request.approve',
        'source.revoked',
      ]),
    );
    expect(actions).not.toContain('list.create');
    expect(actions).not.toContain('search.history.clear');
    expect(all.body.pageSize).toBe(50);

    const byAction = await w.admin
      .req('get', '/platform/audit?action=source.')
      .expect(200);
    expect(
      byAction.body.events.every(
        (e: { action: string }) =>
          e.action.startsWith('source.') || e.action === 'source.',
      ),
    ).toBe(true);
    const byTarget = await w.admin
      .req('get', '/platform/audit?targetType=source&targetId=A')
      .expect(200);
    expect(byTarget.body.total).toBe(2);
    const from = new Date(t.clock.now().getTime() - 10 * DAY_MS).toISOString();
    const recent = await w.admin
      .req('get', `/platform/audit?from=${encodeURIComponent(from)}&targetId=A`)
      .expect(200);
    expect(recent.body.total).toBe(1);
  });

  it('pagina de a 50', async () => {
    for (let i = 0; i < 55; i += 1) {
      await event({
        action: 'source.paused',
        targetType: 'source',
        targetId: String(i),
      });
    }
    const first = await w.admin
      .req('get', '/platform/audit?action=source.paused')
      .expect(200);
    expect(first.body.events).toHaveLength(50);
    const second = await w.admin
      .req('get', '/platform/audit?action=source.paused&page=2')
      .expect(200);
    expect(second.body.events.length).toBeGreaterThanOrEqual(5);
  });

  it('el resto recibe 404', async () => {
    for (const actor of [w.owner, w.reviewer]) {
      await actor.req('get', '/platform/audit').expect(404);
    }
  });
});

describe('HU-059 Lectura del proveedor (OWNER)', () => {
  const base = () => `/suppliers/${w.supplierId}/audit`;

  it('muestra 90 días de eventos del propio proveedor y el staff aparece como genérico', async () => {
    await event({
      action: 'supplier.member.role_change',
      actorUserId: w.owner.userId,
      targetType: 'supplier',
      targetId: w.supplierId,
    });
    await event({
      action: 'source.paused',
      actorUserId: w.admin.userId,
      targetType: 'source',
      targetId: w.sourceId,
      metadata: { reason: 'Revisión' },
    });
    await event({
      action: 'supplier.member.remove',
      targetType: 'supplier',
      targetId: w.supplierId,
      createdAt: new Date(t.clock.now().getTime() - 91 * DAY_MS),
    });
    await event({
      action: 'supplier.member.remove',
      targetType: 'supplier',
      targetId: w.otherSupplierId,
    });
    await event({
      action: 'list.create',
      actorUserId: w.owner.userId,
      targetType: 'supplier',
      targetId: w.supplierId,
    });
    const res = await w.owner.req('get', base()).expect(200);
    const events = res.body.events as {
      action: string;
      actor: { kind?: string; label?: string; name?: string } | null;
    }[];
    expect(events.map((e) => e.action).sort()).toEqual([
      'source.paused',
      'supplier.member.role_change',
    ]);
    const staff = events.find((e) => e.action === 'source.paused');
    expect(staff?.actor).toEqual({
      kind: 'STAFF',
      label: 'Staff de DentSupply',
    });
    expect(JSON.stringify(res.body)).not.toContain('Admin');
    const own = events.find((e) => e.action === 'supplier.member.role_change');
    expect(own?.actor?.name).toBe('Dueña Alfa');
  });

  it('MANAGER y VIEWER reciben 403; otro proveedor 404', async () => {
    await w.manager.req('get', base()).expect(403);
    await w.viewer.req('get', base()).expect(403);
    await w.other.req('get', base()).expect(404);
  });
});

describe('HU-059 Ningún evento guarda secretos', () => {
  it('los eventos que dejan los flujos reales no tienen claves sensibles ni contenido original', async () => {
    const requester = await supplierUser(t, 'Solicitante');
    const req = await requester
      .req('post', '/supplier-requests', requestBody())
      .expect(201);
    await w.admin
      .req(
        'post',
        `/platform/supplier-requests/${req.body.request.id}/approve`,
        {},
      )
      .expect(200);
    await w.admin
      .req('post', `/platform/sources/${w.sourceId}/pause`, { reason: 'Pausa' })
      .expect(200);
    await w.admin
      .req('post', `/platform/sources/${w.sourceId}/resume`, {
        reason: 'Sigue',
      })
      .expect(200);
    await w.owner
      .req('post', `/suppliers/${w.supplierId}/integrations/${w.sourceId}/sync`)
      .expect(202);
    await w.admin
      .req('post', `/platform/sources/${w.sourceId}/revoke`, { reason: 'Fin' })
      .expect(200);
    const rows = await t.prisma.auditEvent.findMany();
    expect(rows.length).toBeGreaterThan(5);
    for (const row of rows) {
      expect(
        findSensitiveMetadata(row.metadata),
        `${row.action} stores sensitive metadata`,
      ).toEqual([]);
    }
    const actions = new Set(rows.map((r) => r.action));
    for (const expected of [
      'supplier_request.submit',
      'supplier_request.approve',
      'source.paused',
      'source.resumed',
      'source.revoked',
    ]) {
      expect(actions.has(expected), expected).toBe(true);
    }
  });
});
