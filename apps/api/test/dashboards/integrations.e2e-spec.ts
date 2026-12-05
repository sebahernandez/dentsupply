import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import { DAY_MS } from '../support/clock.js';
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

const base = () => `/suppliers/${w.supplierId}/integrations`;
const HOUR = 3_600_000;

const run = (
  status: 'COMPLETED' | 'FAILED' | 'PARTIAL',
  agoMs: number,
  scope: 'FULL' | 'INCREMENTAL' = 'FULL',
) =>
  t.prisma.syncRun.create({
    data: {
      sourceId: w.sourceId,
      status,
      complete: status === 'COMPLETED',
      scope,
      startedAt: new Date(t.clock.now().getTime() - agoMs),
      finishedAt: new Date(t.clock.now().getTime() - agoMs + 1000),
    },
  });

const health = async () =>
  (await w.viewer.req('get', `${base()}/${w.sourceId}`).expect(200)).body
    .health as string;

describe('HU-054 Salud de las integraciones', () => {
  it('prioriza REQUIERE RECONEXIÓN > SUSPENDIDA > ERROR > ATRASADA > SALUDABLE', async () => {
    await run('COMPLETED', HOUR);
    expect(await health()).toBe('HEALTHY');

    await run('PARTIAL', 1000);
    expect(await health()).toBe('DELAYED');

    await run('FAILED', 500);
    expect(await health()).toBe('ERROR');

    await t.prisma.source.update({
      where: { id: w.sourceId },
      data: { status: 'SUSPENDED' },
    });
    expect(await health()).toBe('SUSPENDED');

    await t.prisma.source.update({
      where: { id: w.sourceId },
      data: { status: 'REVOKED' },
    });
    expect(await health()).toBe('REQUIRES_RECONNECT');
  });

  it('sin una sincronización exitosa en 72 horas queda atrasada', async () => {
    await run('COMPLETED', 73 * HOUR);
    expect(await health()).toBe('DELAYED');
  });

  it('el detalle trae plataforma, dominio, alcances, fechas y webhook, y nunca un secreto', async () => {
    await run('COMPLETED', 2 * HOUR);
    const res = await w.manager
      .req('get', `${base()}/${w.sourceId}`)
      .expect(200);
    expect(res.body).toMatchObject({
      id: w.sourceId,
      platform: 'WOOCOMMERCE',
      shopDomain: 'tienda-alfa.example.test',
      status: 'ACTIVE',
      health: 'HEALTHY',
    });
    expect(res.body.grantedScopes).toEqual(['read']);
    expect(res.body.lastSuccessfulSyncAt).not.toBeNull();
    expect(res.body.lastAttemptAt).not.toBeNull();
    expect(res.body.nextScheduledSyncAt).not.toBeNull();
    expect(res.body.credentialsSavedAt).not.toBeNull();
    expect(res.body.lastWebhookAt).toBeNull();
    // Only Shopify integrations have webhooks.
    await t.prisma.source.update({
      where: { id: w.sourceId },
      data: { kind: 'SHOPIFY' },
    });
    const received = new Date(t.clock.now().getTime() - HOUR);
    await t.prisma.webhookDelivery.create({
      data: {
        sourceId: w.sourceId,
        deliveryId: 'wh-1',
        topic: 'products/update',
        receivedAt: received,
        expiresAt: new Date(received.getTime() + DAY_MS),
      },
    });
    const shopify = await w.manager
      .req('get', `${base()}/${w.sourceId}`)
      .expect(200);
    expect(shopify.body.lastWebhookAt).toBe(received.toISOString());
    // The stored credentials cannot be read: no scopes, never an error.
    expect(shopify.body.grantedScopes).toEqual([]);
    const text = JSON.stringify([res.body, shopify.body]);
    expect(text).not.toMatch(
      /ciphertext|opaque-encrypted-payload|secret|token|password/i,
    );
  });

  it('la lista muestra solo las integraciones propias', async () => {
    const res = await w.viewer.req('get', base()).expect(200);
    expect(res.body.integrations.map((i: { id: string }) => i.id)).toEqual([
      w.sourceId,
    ]);
    await w.other.req('get', `${base()}/${w.sourceId}`).expect(404);
    await w.other.req('get', base()).expect(404);
  });
});

describe('HU-054 Reconectar', () => {
  it('solo una integración que requiere reconexión se reconecta (409 si no) y exige rol y suscripción', async () => {
    await w.owner.req('post', `${base()}/${w.sourceId}/reconnect`).expect(409);
    await w.viewer.req('post', `${base()}/${w.sourceId}/reconnect`).expect(403);
    await w.other.req('post', `${base()}/${w.sourceId}/reconnect`).expect(404);
    await t.prisma.source.update({
      where: { id: w.sourceId },
      data: { status: 'REVOKED' },
    });
    t.clock.advance(400 * DAY_MS);
    await w.manager
      .req('post', `${base()}/${w.sourceId}/reconnect`)
      .expect(403);
  });
});

describe('HU-054 Sincronizar ahora', () => {
  const sync = (actor = w.owner) =>
    actor.req('post', `${base()}/${w.sourceId}/sync`);

  it('encola una reconciliación completa, audita y no repite lo que ya está en cola', async () => {
    const first = await sync().expect(202);
    expect(first.body.outcome).toBe('QUEUED');
    const again = await sync(w.manager).expect(202);
    expect(again.body.outcome).toBe('ALREADY_QUEUED');
    expect(
      await t.prisma.syncRequest.count({ where: { sourceId: w.sourceId } }),
    ).toBe(1);
    const audit = await t.prisma.auditEvent.findMany({
      where: { action: 'supplier.integration.sync', targetId: w.sourceId },
    });
    expect(audit).toHaveLength(1);
    expect(audit[0]?.actorUserId).toBe(w.owner.userId);
  });

  it('devuelve la sincronización en curso', async () => {
    const running = await t.prisma.syncRun.create({
      data: {
        sourceId: w.sourceId,
        status: 'RUNNING',
        complete: false,
        startedAt: new Date(t.clock.now().getTime() - 1000),
      },
    });
    const res = await sync().expect(202);
    expect(res.body).toMatchObject({
      outcome: 'ALREADY_RUNNING',
      runId: running.id,
    });
    expect(await t.prisma.syncRequest.count()).toBe(0);
  });

  it('permite una por hora y dice cuándo se puede volver a pedir', async () => {
    await sync().expect(202);
    await t.prisma.syncRequest.updateMany({ data: { enqueuedAt: new Date() } });
    t.clock.advance(20 * 60_000);
    const limited = await sync().expect(429);
    expect(limited.body.code).toBe('SYNC_RATE_LIMITED');
    const allowedAt = new Date(limited.body.allowedAt).getTime();
    expect(allowedAt - t.clock.now().getTime()).toBeGreaterThan(30 * 60_000);
    expect(allowedAt - t.clock.now().getTime()).toBeLessThanOrEqual(
      40 * 60_000,
    );
    t.clock.advance(41 * 60_000);
    expect((await sync().expect(202)).body.outcome).toBe('QUEUED');
  });

  it.each(['WOOCOMMERCE', 'SHOPIFY'] as const)(
    'peticiones concurrentes crean una sola solicitud (%s)',
    async (kind) => {
      await t.prisma.source.update({
        where: { id: w.sourceId },
        data: { kind },
      });
      const results = await Promise.all(
        Array.from({ length: 6 }, (_, i) => sync(i % 2 ? w.manager : w.owner)),
      );
      expect(results.every((r) => r.status === 202)).toBe(true);
      expect(results.filter((r) => r.body.outcome === 'QUEUED')).toHaveLength(
        1,
      );
      // The rest get the idempotent answer for the SAME queued request.
      const queued = await t.prisma.syncRequest.findFirstOrThrow();
      for (const r of results.filter((r) => r.body.outcome !== 'QUEUED')) {
        expect(r.body.outcome).toBe('ALREADY_QUEUED');
      }
      expect(await t.prisma.syncRequest.count()).toBe(1);
      expect(queued.sourceId).toBe(w.sourceId);
      expect(
        await t.prisma.auditEvent.count({
          where: { action: 'supplier.integration.sync' },
        }),
      ).toBe(1);
    },
  );

  it('el VIEWER recibe 403; sin suscripción vigente se rechaza; una fuente no activa da 409', async () => {
    await sync(w.viewer).expect(403);
    await t.prisma.source.update({
      where: { id: w.sourceId },
      data: { status: 'SUSPENDED' },
    });
    const notActive = await sync().expect(409);
    expect(notActive.body.code).toBe('SOURCE_NOT_ACTIVE');
    t.clock.advance(400 * DAY_MS);
    const lapsed = await sync().expect(403);
    expect(lapsed.body.code).toBe('SUBSCRIPTION_REQUIRED');
  });
});
