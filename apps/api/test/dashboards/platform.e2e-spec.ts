import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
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

const HOUR = 3_600_000;
const src = (id: string, rest = '') => `/platform/sources/${id}${rest}`;

describe('HU-057 Cola de solicitudes', () => {
  it('PENDING primero, de la más antigua a la más reciente, y luego las decididas con quién y cuándo', async () => {
    const a = await supplierUser(t, 'Primera');
    const b = await supplierUser(t, 'Segunda');
    const c = await supplierUser(t, 'Tercera');
    const ids: string[] = [];
    for (const actor of [a, b, c]) {
      const res = await actor
        .req('post', '/supplier-requests', requestBody())
        .expect(201);
      ids.push(res.body.request.id);
    }
    await w.admin
      .req('post', `/platform/supplier-requests/${ids[0]}/approve`, {})
      .expect(200);
    const res = await w.admin
      .req('get', '/platform/supplier-requests?status=ALL')
      .expect(200);
    expect(res.body.requests.map((r: { id: string }) => r.id)).toEqual([
      ids[1],
      ids[2],
      ids[0],
    ]);
    const decided = res.body.requests[2];
    expect(decided.decidedBy).toEqual({
      id: w.admin.userId,
      name: 'Admin',
    });
    const approved = await w.admin
      .req('get', '/platform/supplier-requests?status=APPROVED')
      .expect(200);
    expect(approved.body.requests).toHaveLength(1);
  });

  it('quien no es PLATFORM_ADMIN recibe 404', async () => {
    for (const actor of [w.owner, w.reviewer]) {
      await actor.req('get', '/platform/supplier-requests').expect(404);
    }
  });
});

describe('HU-058 Fuentes (plataforma)', () => {
  const makeSource = (data: Record<string, unknown> = {}) =>
    t.prisma.source.create({
      data: {
        supplierId: w.supplierId,
        name: 'Fuente',
        kind: 'FILE_IMPORT',
        domain: 'fuente.example.test',
        ...data,
      } as never,
    });

  it('reanudar una fuente privada la deja ACTIVE y pide una reconciliación completa', async () => {
    const s = await makeSource({
      status: 'PAUSED',
      statusReason: 'x',
      isPrivateIntegration: true,
    });
    await w.admin
      .req('post', src(s.id, '/resume'), { reason: 'Listo' })
      .expect(200);
    const row = await t.prisma.source.findUniqueOrThrow({
      where: { id: s.id },
    });
    expect(row.status).toBe('ACTIVE');
    expect(
      await t.prisma.syncRequest.count({ where: { sourceId: s.id } }),
    ).toBe(1);
  });

  it('reanudar una fuente pública solo la activa con evidencia de menos de 90 días; si no, queda pendiente de verificación', async () => {
    const fresh = await makeSource({ kind: 'PUBLIC', status: 'PAUSED' });
    await t.prisma.sourcePermissionEvidence.create({
      data: {
        sourceId: fresh.id,
        basis: 'TERMS_AND_ROBOTS',
        reference: 'Términos',
        verifiedAt: new Date(t.clock.now().getTime() - 10 * DAY_MS),
      },
    });
    const old = await makeSource({
      kind: 'PUBLIC',
      status: 'PAUSED',
      domain: 'otra.example.test',
    });
    await t.prisma.sourcePermissionEvidence.create({
      data: {
        sourceId: old.id,
        basis: 'TERMS_AND_ROBOTS',
        reference: 'Términos',
        verifiedAt: new Date(t.clock.now().getTime() - 100 * DAY_MS),
      },
    });
    const a = await w.admin
      .req('post', src(fresh.id, '/resume'), { reason: 'Seguimos' })
      .expect(200);
    const b = await w.admin
      .req('post', src(old.id, '/resume'), { reason: 'Seguimos' })
      .expect(200);
    expect(a.body.source.status).toBe('ACTIVE');
    expect(b.body.source.status).toBe('PENDING_VERIFICATION');
  });

  it('revocar con motivo: REVOKED, publicaciones no vigentes al instante, credenciales borradas y OWNERs avisados con el motivo', async () => {
    const s = await t.prisma.source.update({
      where: { id: w.sourceId },
      data: { name: 'Tienda Alfa' },
    });
    await t.prisma.publication.create({
      data: {
        supplierId: w.supplierId,
        sourceId: s.id,
        externalId: 'p-1',
        status: 'ACTIVE',
        title: 'Resina',
        contentHash: 'h',
        lastSeenAt: new Date(),
        normalizerVersion: '1',
        brandMatch: 'UNNORMALIZED',
      },
    });
    await w.admin.req('post', src(s.id, '/revoke'), {}).expect(400);
    const res = await w.admin
      .req('post', src(s.id, '/revoke'), { reason: 'Incumple las condiciones' })
      .expect(200);
    expect(res.body.source.status).toBe('REVOKED');
    expect(
      await t.prisma.publication.count({
        where: { sourceId: s.id, status: 'NOT_CURRENT' },
      }),
    ).toBe(1);
    expect(
      await t.prisma.sourceCredential.count({ where: { sourceId: s.id } }),
    ).toBe(0);
    const audit = await t.prisma.auditEvent.findFirstOrThrow({
      where: { action: 'source.revoked', targetId: s.id },
    });
    expect(audit.actorUserId).toBe(w.admin.userId);
    expect(JSON.stringify(audit.metadata)).toContain(
      'Incumple las condiciones',
    );
    const ownerEmail = (
      await t.prisma.user.findUniqueOrThrow({ where: { id: w.owner.userId } })
    ).email;
    expect(t.mailer.last(ownerEmail)?.text).toContain(
      'Incumple las condiciones',
    );
  });

  it('pausar avisa a los OWNERs de una integración privada con el motivo', async () => {
    await w.admin
      .req('post', src(w.sourceId, '/pause'), { reason: 'Revisión interna' })
      .expect(200);
    const ownerEmail = (
      await t.prisma.user.findUniqueOrThrow({ where: { id: w.owner.userId } })
    ).email;
    expect(t.mailer.last(ownerEmail)?.text).toContain('Revisión interna');
  });

  it('el historial de ejecuciones de la fuente', async () => {
    await t.prisma.syncRun.create({
      data: { sourceId: w.sourceId, status: 'FAILED', complete: false },
    });
    const res = await w.admin.req('get', src(w.sourceId, '/runs')).expect(200);
    expect(res.body.runs).toHaveLength(1);
    expect(res.body.runs[0].status).toBe('FAILED');
    await w.reviewer.req('get', src(w.sourceId, '/runs')).expect(404);
  });

  it('sincronizar ahora: privada una vez por hora, pública una vez por 24 horas, y devuelve la corrida en curso', async () => {
    const sync = (id: string) =>
      w.admin.req('post', src(id, '/sync'), { reason: 'Revisión' });
    expect((await sync(w.sourceId).expect(202)).body.outcome).toBe('QUEUED');
    await t.prisma.syncRequest.updateMany({ data: { enqueuedAt: new Date() } });
    t.clock.advance(2 * HOUR);
    expect((await sync(w.sourceId).expect(202)).body.outcome).toBe('QUEUED');
    await t.prisma.syncRequest.updateMany({ data: { enqueuedAt: new Date() } });
    t.clock.advance(30 * 60_000);
    const limited = await sync(w.sourceId).expect(429);
    expect(limited.body.allowedAt).toBeDefined();

    const pub = await makeSource({ kind: 'PUBLIC', status: 'ACTIVE' });
    expect((await sync(pub.id).expect(202)).body.outcome).toBe('QUEUED');
    await t.prisma.syncRequest.updateMany({ data: { enqueuedAt: new Date() } });
    t.clock.advance(5 * HOUR);
    await sync(pub.id).expect(429);
    t.clock.advance(20 * HOUR);
    expect((await sync(pub.id).expect(202)).body.outcome).toBe('QUEUED');

    const running = await makeSource({ domain: 'run.example.test' });
    const runRow = await t.prisma.syncRun.create({
      data: {
        sourceId: running.id,
        status: 'RUNNING',
        complete: false,
        startedAt: new Date(t.clock.now().getTime() - 1000),
      },
    });
    const res = await sync(running.id).expect(202);
    expect(res.body).toMatchObject({
      outcome: 'ALREADY_RUNNING',
      runId: runRow.id,
    });

    const audits = await t.prisma.auditEvent.findMany({
      where: { action: 'source.manual_sync' },
    });
    expect(audits.length).toBe(4);
    expect(audits.every((a) => a.actorUserId === w.admin.userId)).toBe(true);
  });

  it('solo PLATFORM_ADMIN: el resto recibe 404', async () => {
    for (const actor of [w.owner, w.reviewer]) {
      await actor
        .req('post', src(w.sourceId, '/revoke'), { reason: 'abc' })
        .expect(404);
      await actor
        .req('post', src(w.sourceId, '/sync'), { reason: 'abc' })
        .expect(404);
    }
  });
});
