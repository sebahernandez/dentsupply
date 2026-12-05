import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  IngestionService,
  PrismaAuditLog,
  PrismaCatalogStore,
  SubscriptionLifecycleService,
} from '@dentsupply/catalog';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import { InMemoryFeed, feedItem } from '../support/catalog.js';
import { signedInUser, type Actor } from '../support/clinics.js';
import { DAY_MS } from '../support/clock.js';
import {
  addSupplierMember,
  createPrivateSource,
  createSupplier,
  platformAdmin,
  requestBody,
  santiagoLocal,
  supplierUser,
} from '../support/suppliers.js';

let t: TestApp;
let admin: Actor;
let lifecycle: SubscriptionLifecycleService;
beforeAll(async () => {
  t = await createTestApp();
  lifecycle = t.app.get(SubscriptionLifecycleService);
});
afterAll(async () => {
  await t.close();
});
beforeEach(async () => {
  await resetDatabase(t.prisma);
  t.mailer.clear();
  t.clock.reset();
  admin = await platformAdmin(t);
});

/** An approved supplier through the real request flow: no subscription yet. */
async function approvedSupplier(name = 'Dueña de Insumos') {
  const owner = await supplierUser(t, name);
  const created = await owner
    .req(
      'post',
      '/supplier-requests',
      requestBody({ legalName: `${name} SpA` }),
    )
    .expect(201);
  await admin
    .req(
      'post',
      `/platform/supplier-requests/${created.body.request.id}/approve`,
      {},
    )
    .expect(200);
  const membership = await t.prisma.supplierMembership.findUniqueOrThrow({
    where: { userId: owner.userId },
  });
  return { owner, supplierId: membership.supplierId };
}

const registerPeriod = (
  supplierId: string,
  body: { startsAt: string; endsAt: string; paymentReference?: string },
) =>
  admin.req('post', `/platform/suppliers/${supplierId}/subscription-periods`, {
    paymentReference: 'PAGO-1',
    ...body,
  });

const around = (startDays: number, endDays: number) => {
  const now = t.clock.now().getTime();
  return {
    startsAt: santiagoLocal(new Date(now + startDays * DAY_MS)),
    endsAt: santiagoLocal(new Date(now + endDays * DAY_MS)),
  };
};

const sweep = () => lifecycle.sweep(t.clock.now());

describe('HU-040 Suscripción', () => {
  it('Sin suscripción vigente: puede igualmente desconectar sus integraciones', async () => {
    const { owner, supplierId } = await approvedSupplier();
    const manager = await supplierUser(t, 'Gestora');
    await addSupplierMember(t, supplierId, manager, 'MANAGER');
    const viewer = await supplierUser(t, 'Lector');
    await addSupplierMember(t, supplierId, viewer, 'VIEWER');
    const outsider = await supplierUser(t, 'Ajena');
    await createSupplier(t, outsider, { name: 'Otro SpA' });
    const first = await createPrivateSource(t, supplierId);
    const second = await createPrivateSource(t, supplierId, { name: 'Otra' });
    const ingestion = new IngestionService({
      store: new PrismaCatalogStore(t.prisma),
      audit: new PrismaAuditLog(t.prisma),
      clock: t.clock,
    });
    await ingestion.runSync(
      first.sourceId,
      new InMemoryFeed([feedItem({ id: 'p-1', title: 'Resina A2' })]),
    );
    const path = (id: string) =>
      `/suppliers/${supplierId}/sources/${id}/disconnect`;

    // No subscription in force: VIEWER and outsiders are still refused.
    const denied = await viewer.req('post', path(first.sourceId)).expect(403);
    expect(denied.body.code).toBe('SUPPLIER_PERMISSION_DENIED');
    await outsider.req('post', path(first.sourceId)).expect(404);
    expect(await t.prisma.sourceCredential.count()).toBe(2);

    // MANAGER and OWNER can.
    for (const [actor, ids] of [
      [manager, first],
      [owner, second],
    ] as const) {
      const res = await actor.req('post', path(ids.sourceId)).expect(200);
      expect(res.body.source.status).toBe('REVOKED');
      expect(
        await t.prisma.sourceCredential.count({
          where: { id: ids.credentialId },
        }),
      ).toBe(0);
      expect(
        (
          await t.prisma.source.findUniqueOrThrow({
            where: { id: ids.sourceId },
          })
        ).status,
      ).toBe('REVOKED');
      expect(
        await t.prisma.auditEvent.count({
          where: {
            action: 'supplier.integration.disconnect',
            actorUserId: actor.userId,
            targetId: ids.sourceId,
          },
        }),
      ).toBe(1);
    }
    expect(
      (
        await t.prisma.publication.findMany({
          where: { sourceId: first.sourceId },
        })
      ).map((p) => p.status),
    ).toEqual(['NOT_CURRENT']);
    // Everything else stays gated.
    const gated = await owner
      .req('get', `/suppliers/${supplierId}/sources`)
      .expect(403);
    expect(gated.body.code).toBe('SUBSCRIPTION_REQUIRED');
  });

  it('Registrar un período', async () => {
    const { owner, supplierId } = await approvedSupplier();
    const res = await registerPeriod(supplierId, {
      startsAt: '2026-01-01',
      endsAt: '2090-12-31T23:59',
      paymentReference: 'TRANSFERENCIA 8841',
    }).expect(201);

    // Wall-clock America/Santiago (UTC-3 in summer, UTC-4 in winter).
    expect(res.body.period).toMatchObject({
      startsAt: '2026-01-01T03:00:00.000Z',
      endsAt: '2091-01-01T02:59:00.000Z',
      paymentReference: 'TRANSFERENCIA 8841',
    });
    expect(res.body.subscription).toMatchObject({
      state: 'ACTIVE',
      validUntil: '2091-01-01T02:59:00.000Z',
    });
    const row = await t.prisma.subscriptionPeriod.findFirstOrThrow({
      where: { supplierId },
    });
    expect(row.createdById).toBe(admin.userId);
    expect(
      (await t.prisma.supplier.findUniqueOrThrow({ where: { id: supplierId } }))
        .status,
    ).toBe('ACTIVE');
    const audit = await t.prisma.auditEvent.findFirstOrThrow({
      where: { action: 'subscription.period_registered' },
    });
    expect(audit).toMatchObject({
      actorUserId: admin.userId,
      targetId: supplierId,
    });
    expect(JSON.stringify(audit.metadata)).not.toContain('TRANSFERENCIA');

    // The OWNER sees the subscription (with its history); "vigente" comes from the periods.
    const status = await owner
      .req('get', `/suppliers/${supplierId}/subscription`)
      .expect(200);
    expect(status.body.subscription.state).toBe('ACTIVE');
    expect(status.body.periods).toHaveLength(1);
    expect(status.body.periods[0].paymentReference).toBe('TRANSFERENCIA 8841');
  });

  it('Registrar un período: las fechas se interpretan en America/Santiago, también en invierno', async () => {
    const { supplierId } = await approvedSupplier();
    const res = await registerPeriod(supplierId, {
      startsAt: '2090-07-01',
      endsAt: '2090-08-01T12:30',
    }).expect(201);
    expect(res.body.period.startsAt).toBe('2090-07-01T04:00:00.000Z');
    expect(res.body.period.endsAt).toBe('2090-08-01T16:30:00.000Z');
    // Dates with a UTC offset or free text are not accepted.
    const bad = await registerPeriod(supplierId, {
      startsAt: '2091-01-01T00:00:00Z',
      endsAt: 'mañana',
    }).expect(400);
    expect(Object.keys(bad.body.fields).sort()).toEqual(['endsAt', 'startsAt']);
  });

  it('Activación', async () => {
    const { owner, supplierId } = await approvedSupplier();
    await registerPeriod(supplierId, around(-1, 30)).expect(201);
    const manager = await supplierUser(t, 'Gestora');
    await addSupplierMember(t, supplierId, manager, 'MANAGER');
    const { sourceId } = await createPrivateSource(t, supplierId);

    for (const actor of [owner, manager]) {
      const overview = await actor
        .req('get', `/suppliers/${supplierId}/overview`)
        .expect(200);
      expect(overview.body.subscription.state).toBe('ACTIVE');
      expect(overview.body.sources).toEqual([
        expect.objectContaining({ id: sourceId, status: 'ACTIVE' }),
      ]);
      await actor.req('get', `/suppliers/${supplierId}/sources`).expect(200);
    }
    // Only the OWNER sees the members in the overview.
    expect(
      (await owner.req('get', `/suppliers/${supplierId}/overview`)).body
        .members,
    ).toHaveLength(2);
    expect(
      (await manager.req('get', `/suppliers/${supplierId}/overview`)).body
        .members,
    ).toBeNull();
  });

  it('Sin suscripción vigente: solo se ve el estado de la suscripción', async () => {
    const { owner, supplierId } = await approvedSupplier();
    const { sourceId } = await createPrivateSource(t, supplierId);
    const manager = await supplierUser(t, 'Gestora');
    const memberId = await addSupplierMember(t, supplierId, manager, 'MANAGER');

    for (const actor of [owner, manager]) {
      // The one endpoint that answers: the status.
      const status = await actor
        .req('get', `/suppliers/${supplierId}/subscription`)
        .expect(200);
      expect(status.body.subscription.state).toBe('NONE');
      const blocked: Array<[string, string, unknown?]> = [
        ['get', `/suppliers/${supplierId}/overview`],
        ['get', `/suppliers/${supplierId}/sources`],
      ];
      for (const [method, path, body] of blocked) {
        const res = await actor.req(method as 'get', path, body);
        expect(res.status, `${method} ${path}`).toBe(403);
        expect(res.body.code).toBe('SUBSCRIPTION_REQUIRED');
      }
    }
    for (const [method, path, body] of [
      ['get', `/suppliers/${supplierId}/members`],
      [
        'patch',
        `/suppliers/${supplierId}/members/${memberId}`,
        { role: 'VIEWER' },
      ],
      ['get', `/suppliers/${supplierId}/invitations`],
      [
        'post',
        `/suppliers/${supplierId}/invitations`,
        { email: 'x@example.test', role: 'VIEWER' },
      ],
    ] as Array<[string, string, unknown?]>) {
      const res = await owner.req(method as 'get', path, body);
      expect(res.status, `${method} ${path}`).toBe(403);
      expect(res.body.code).toBe('SUBSCRIPTION_REQUIRED');
    }
    // Nothing was disconnected or changed.
    expect(
      (await t.prisma.source.findUniqueOrThrow({ where: { id: sourceId } }))
        .status,
    ).toBe('ACTIVE');
    // A period that has not started yet is not "vigente" either.
    await registerPeriod(supplierId, around(5, 30)).expect(201);
    const upcoming = await owner
      .req('get', `/suppliers/${supplierId}/subscription`)
      .expect(200);
    expect(upcoming.body.subscription.state).toBe('UPCOMING');
    await owner.req('get', `/suppliers/${supplierId}/overview`).expect(403);
  });

  describe('Vencimiento', () => {
    /** Supplier with a private integration (+ credentials) and a public source. */
    async function subscribedWithSources() {
      const { owner, supplierId } = await approvedSupplier();
      await registerPeriod(supplierId, around(-1, 10)).expect(201);
      const priv = await createPrivateSource(t, supplierId);
      const publicSource = await t.prisma.source.create({
        data: { supplierId, name: 'Sitio público', kind: 'PUBLIC' },
      });
      const ingestion = new IngestionService({
        store: new PrismaCatalogStore(t.prisma),
        audit: new PrismaAuditLog(t.prisma),
        clock: t.clock,
      });
      const items = [
        feedItem({ id: 'p-1', title: 'Resina A2' }),
        feedItem({ id: 'p-2', title: 'Resina A3' }),
      ];
      await ingestion.runSync(priv.sourceId, new InMemoryFeed(items));
      await ingestion.runSync(publicSource.id, new InMemoryFeed(items));
      return {
        owner,
        supplierId,
        priv,
        publicSourceId: publicSource.id,
        ingestion,
        items,
      };
    }
    const statusesOf = async (sourceId: string) =>
      (
        await t.prisma.publication.findMany({
          where: { sourceId },
          orderBy: { externalId: 'asc' },
        })
      ).map((p) => p.status);

    it('Vencimiento', async () => {
      const { owner, supplierId, priv, publicSourceId } =
        await subscribedWithSources();
      expect(await statusesOf(priv.sourceId)).toEqual(['ACTIVE', 'ACTIVE']);

      // Before the end date nothing happens.
      t.clock.advance(9 * DAY_MS);
      expect(await sweep()).toMatchObject({ suspended: 0 });
      expect(await statusesOf(priv.sourceId)).toEqual(['ACTIVE', 'ACTIVE']);

      // Past the end date (no grace period): the panel closes at once...
      t.clock.advance(2 * DAY_MS);
      const blocked = await owner
        .req('get', `/suppliers/${supplierId}/overview`)
        .expect(403);
      expect(blocked.body.code).toBe('SUBSCRIPTION_REQUIRED');
      // ...and the sweep (the worker job) suspends the integrations.
      expect(await sweep()).toMatchObject({
        suppliersChecked: 1,
        suspended: 1,
      });

      expect(
        (
          await t.prisma.supplier.findUniqueOrThrow({
            where: { id: supplierId },
          })
        ).status,
      ).toBe('SUSPENDED');
      expect(
        (
          await t.prisma.source.findUniqueOrThrow({
            where: { id: priv.sourceId },
          })
        ).status,
      ).toBe('SUSPENDED');
      // Historic, not current; never deleted.
      expect(await statusesOf(priv.sourceId)).toEqual([
        'NOT_CURRENT',
        'NOT_CURRENT',
      ]);
      // Credentials are kept, unused and untouched.
      const credential = await t.prisma.sourceCredential.findUniqueOrThrow({
        where: { id: priv.credentialId },
      });
      expect(credential.ciphertext).toBe('opaque-encrypted-payload');
      // The permitted public sources keep being indexed, independently.
      expect(await statusesOf(publicSourceId)).toEqual(['ACTIVE', 'ACTIVE']);
      expect(
        (
          await t.prisma.source.findUniqueOrThrow({
            where: { id: publicSourceId },
          })
        ).status,
      ).toBe('ACTIVE');
      const audit = await t.prisma.auditEvent.findFirstOrThrow({
        where: { action: 'subscription.expired' },
      });
      expect(audit.targetId).toBe(supplierId);

      // Idempotent: a second sweep changes nothing.
      expect(await sweep()).toMatchObject({ suspended: 0, reactivated: 0 });
      expect(
        await t.prisma.auditEvent.count({
          where: { action: 'subscription.expired' },
        }),
      ).toBe(1);
      // And only the status endpoint answers now.
      await owner
        .req('get', `/suppliers/${supplierId}/subscription`)
        .expect(200);
    });

    it('Vencimiento: el barrido no toca a los proveedores sin suscripciones gestionadas', async () => {
      // A supplier loaded by the admin CLI (never managed) stays as it is.
      const legacy = await t.prisma.supplier.create({
        data: { name: 'Proveedor CLI', kind: 'ASSOCIATE' },
      });
      const source = await t.prisma.source.create({
        data: {
          supplierId: legacy.id,
          name: 'Fuente CLI',
          kind: 'FILE_IMPORT',
          isPrivateIntegration: true,
        },
      });
      expect(await sweep()).toMatchObject({
        suppliersChecked: 0,
        suspended: 0,
      });
      expect(
        (
          await t.prisma.supplier.findUniqueOrThrow({
            where: { id: legacy.id },
          })
        ).status,
      ).toBe('ACTIVE');
      expect(
        (await t.prisma.source.findUniqueOrThrow({ where: { id: source.id } }))
          .status,
      ).toBe('ACTIVE');
    });

    it('Reactivación', async () => {
      const { owner, supplierId, priv, publicSourceId, ingestion, items } =
        await subscribedWithSources();
      t.clock.advance(11 * DAY_MS);
      await sweep();
      expect(await statusesOf(priv.sourceId)).toEqual([
        'NOT_CURRENT',
        'NOT_CURRENT',
      ]);

      // A reconciliation of a supplier that is NOT subscribed keeps them historic.
      await ingestion.runSync(priv.sourceId, new InMemoryFeed(items));
      expect(await statusesOf(priv.sourceId)).toEqual([
        'NOT_CURRENT',
        'NOT_CURRENT',
      ]);

      // The staff registers a new valid period.
      const res = await registerPeriod(supplierId, around(-1, 30)).expect(201);
      expect(res.body.subscription.state).toBe('ACTIVE');

      expect(
        (
          await t.prisma.supplier.findUniqueOrThrow({
            where: { id: supplierId },
          })
        ).status,
      ).toBe('ACTIVE');
      expect(
        (
          await t.prisma.source.findUniqueOrThrow({
            where: { id: priv.sourceId },
          })
        ).status,
      ).toBe('ACTIVE');
      // The new period does NOT make anything current by itself: only the
      // reconciliation that sees a publication again does.
      expect(await statusesOf(priv.sourceId)).toEqual([
        'NOT_CURRENT',
        'NOT_CURRENT',
      ]);
      // One full reconciliation is queued (outbox drained by the worker).
      const queued = await t.prisma.syncRequest.findMany();
      expect(queued).toEqual([
        expect.objectContaining({
          sourceId: priv.sourceId,
          reason: 'SUBSCRIPTION_REACTIVATED',
          enqueuedAt: null,
        }),
      ]);
      // The panel works again.
      await owner.req('get', `/suppliers/${supplierId}/overview`).expect(200);
      // Re-reconciling does not queue it twice.
      await lifecycle.reconcileSupplier(supplierId, t.clock.now());
      await sweep();
      expect(await t.prisma.syncRequest.count()).toBe(1);

      // The reconciliation brings back what the store still has and drops the rest.
      await ingestion.runSync(priv.sourceId, new InMemoryFeed([items[0]!]));
      expect(await statusesOf(priv.sourceId)).toEqual([
        'ACTIVE',
        'MISSING_AT_SOURCE',
      ]);
      // A publication the reconciliation did not see never becomes current,
      // even after another reconciliation that still does not see it.
      await ingestion.runSync(priv.sourceId, new InMemoryFeed([items[0]!]));
      expect(await statusesOf(priv.sourceId)).toEqual([
        'ACTIVE',
        'MISSING_AT_SOURCE',
      ]);
      // The public source was never touched.
      expect(await statusesOf(publicSourceId)).toEqual(['ACTIVE', 'ACTIVE']);
      // The first period activated the supplier, the second one reactivated it.
      expect(
        await t.prisma.auditEvent.count({
          where: { action: 'subscription.reactivated' },
        }),
      ).toBe(2);
    });

    it('Reactivación: una fuente revocada o en pausa no vuelve a ACTIVE sola', async () => {
      const { supplierId, priv } = await subscribedWithSources();
      const paused = await t.prisma.source.create({
        data: {
          supplierId,
          name: 'Pausada',
          kind: 'WOOCOMMERCE',
          isPrivateIntegration: true,
          status: 'PAUSED',
        },
      });
      await t.prisma.source.update({
        where: { id: priv.sourceId },
        data: { status: 'REVOKED' },
      });
      t.clock.advance(11 * DAY_MS);
      await sweep();
      await registerPeriod(supplierId, around(-1, 30)).expect(201);
      const states = await t.prisma.source.findMany({
        where: { id: { in: [paused.id, priv.sourceId] } },
        orderBy: { name: 'asc' },
      });
      expect(states.map((s) => s.status).sort()).toEqual(['PAUSED', 'REVOKED']);
      expect(await t.prisma.syncRequest.count()).toBe(0);
    });
  });

  describe('Aviso previo', () => {
    async function ownersAndPeriod(endDays: number) {
      const { owner, supplierId } = await approvedSupplier();
      const secondOwner = await supplierUser(t, 'Segunda Dueña');
      await addSupplierMember(t, supplierId, secondOwner, 'OWNER');
      const manager = await supplierUser(t, 'Gestora');
      await addSupplierMember(t, supplierId, manager, 'MANAGER');
      await registerPeriod(supplierId, around(-1, endDays)).expect(201);
      t.mailer.clear();
      return { owner, secondOwner, manager, supplierId };
    }
    const reminders = (email: string) =>
      t.mailer.to(email).filter((m) => m.subject.includes('suscripción'));

    it('Aviso previo', async () => {
      const { owner, secondOwner, manager } = await ownersAndPeriod(20);

      // More than 14 days left: nothing yet.
      await sweep();
      expect(reminders(owner.email)).toHaveLength(0);

      // 14 days left: the OWNERs are warned (not the MANAGER).
      t.clock.advance(6 * DAY_MS + 60_000);
      expect(await sweep()).toMatchObject({ remindersSent: 2 });
      for (const o of [owner, secondOwner]) {
        const mail = reminders(o.email);
        expect(mail).toHaveLength(1);
        expect(mail[0]!.subject).toContain('vence en 14 días');
        expect(mail[0]!.text).toContain('Dueña de Insumos SpA');
        expect(mail[0]!.text).not.toMatch(/token=|password|contraseña/i);
      }
      expect(reminders(manager.email)).toHaveLength(0);

      // Never twice for the same threshold, however often the job runs.
      await sweep();
      await sweep();
      expect(reminders(owner.email)).toHaveLength(1);

      // 3 days left: the second and last warning.
      t.clock.advance(11 * DAY_MS);
      await sweep();
      expect(reminders(owner.email)).toHaveLength(2);
      expect(reminders(owner.email)[1]!.subject).toContain('vence en 3 días');
      await sweep();
      expect(reminders(owner.email)).toHaveLength(2);
      expect(reminders(secondOwner.email)).toHaveLength(2);
    });

    it('Aviso previo: dos barridos simultáneos envían un solo aviso', async () => {
      const { owner } = await ownersAndPeriod(13);
      await Promise.all([sweep(), sweep(), sweep()]);
      expect(reminders(owner.email)).toHaveLength(1);
      expect(
        await t.prisma.subscriptionReminder.count({
          where: { thresholdDays: 14 },
        }),
      ).toBe(1);
    });

    it('Aviso previo: si el correo falla, el siguiente barrido lo reintenta', async () => {
      const { owner } = await ownersAndPeriod(13);
      t.mailer.failing = true;
      try {
        expect(await sweep()).toMatchObject({ remindersSent: 0 });
      } finally {
        t.mailer.failing = false;
      }
      expect(await t.prisma.subscriptionReminder.count()).toBe(0);
      await sweep();
      expect(reminders(owner.email)).toHaveLength(1);
    });

    it('Aviso previo: un solo correo cubre los umbrales ya cruzados', async () => {
      const { owner } = await ownersAndPeriod(2);
      await sweep();
      expect(reminders(owner.email)).toHaveLength(1);
      expect(await t.prisma.subscriptionReminder.count()).toBe(2);
      await sweep();
      expect(reminders(owner.email)).toHaveLength(1);
    });

    it('Aviso previo: una renovación contigua evita avisar del período que se encadena', async () => {
      const { owner, supplierId } = await ownersAndPeriod(13);
      const end = await t.prisma.subscriptionPeriod.findFirstOrThrow({
        where: { supplierId },
      });
      await registerPeriod(supplierId, {
        startsAt: santiagoLocal(end.endsAt),
        endsAt: santiagoLocal(new Date(end.endsAt.getTime() + 365 * DAY_MS)),
      }).expect(201);
      t.mailer.clear();
      await sweep();
      expect(reminders(owner.email)).toHaveLength(0);
    });

    it('Aviso previo: sin suscripción vigente no se avisa', async () => {
      const { owner } = await approvedSupplier('Sin Periodo');
      await sweep();
      expect(reminders(owner.email)).toHaveLength(0);
    });
  });

  describe('Períodos inválidos', () => {
    it('Períodos inválidos: término anterior o igual al inicio', async () => {
      const { supplierId } = await approvedSupplier();
      for (const [startsAt, endsAt] of [
        ['2090-02-01', '2090-01-01'],
        ['2090-02-01', '2090-02-01'],
        ['2090-02-01T10:00', '2090-02-01T10:00'],
      ]) {
        const res = await registerPeriod(supplierId, {
          startsAt,
          endsAt,
        }).expect(400);
        expect(res.body.code).toBe('INVALID_PERIOD');
      }
      expect(await t.prisma.subscriptionPeriod.count()).toBe(0);
    });

    it('Períodos inválidos: superposición con otro período del mismo proveedor', async () => {
      const { supplierId } = await approvedSupplier();
      await registerPeriod(supplierId, {
        startsAt: '2090-01-01',
        endsAt: '2090-02-01',
      }).expect(201);
      for (const [startsAt, endsAt] of [
        ['2090-01-15', '2090-03-01'],
        ['2089-12-01', '2090-01-02'],
        ['2090-01-10', '2090-01-20'],
        ['2089-12-01', '2090-03-01'],
      ]) {
        const res = await registerPeriod(supplierId, {
          startsAt,
          endsAt,
        }).expect(409);
        expect(res.body.code).toBe('PERIOD_OVERLAP');
      }
      // Back-to-back and separate periods are fine; another supplier is independent.
      await registerPeriod(supplierId, {
        startsAt: '2090-02-01',
        endsAt: '2090-03-01',
      }).expect(201);
      await registerPeriod(supplierId, {
        startsAt: '2090-06-01',
        endsAt: '2090-07-01',
      }).expect(201);
      const other = await approvedSupplier('Otra Dueña');
      await registerPeriod(other.supplierId, {
        startsAt: '2090-01-01',
        endsAt: '2090-02-01',
      }).expect(201);
      expect(await t.prisma.subscriptionPeriod.count()).toBe(4);
    });

    it('Períodos inválidos: registros simultáneos que se superponen dejan uno solo', async () => {
      const { supplierId } = await approvedSupplier();
      const results = await Promise.all(
        [1, 2, 3, 4, 5].map(() =>
          registerPeriod(supplierId, {
            startsAt: '2090-01-01',
            endsAt: '2090-02-01',
          }),
        ),
      );
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect(results.filter((r) => r.status === 409)).toHaveLength(4);
      expect(await t.prisma.subscriptionPeriod.count()).toBe(1);
    });

    it('Períodos inválidos: solo para proveedores asociados existentes, y solo el administrador', async () => {
      const { supplierId } = await approvedSupplier();
      const external = await t.prisma.supplier.create({
        data: { name: 'Externo', kind: 'EXTERNAL' },
      });
      const body = {
        startsAt: '2090-01-01',
        endsAt: '2090-02-01',
        paymentReference: 'x',
      };
      await admin
        .req(
          'post',
          `/platform/suppliers/${external.id}/subscription-periods`,
          body,
        )
        .expect(409);
      await admin
        .req(
          'post',
          '/platform/suppliers/00000000-0000-4000-8000-000000000000/subscription-periods',
          body,
        )
        .expect(404);
      await admin
        .req('post', `/platform/suppliers/${supplierId}/subscription-periods`, {
          ...body,
          paymentReference: '',
        })
        .expect(400);
      const professional = await signedInUser(t);
      await professional
        .req(
          'post',
          `/platform/suppliers/${supplierId}/subscription-periods`,
          body,
        )
        .expect(404);
      expect(await t.prisma.subscriptionPeriod.count()).toBe(0);
    });
  });
});
