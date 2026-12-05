import type { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  ListProcessingOutbox,
  VersionSearchOutbox,
} from '@dentsupply/ingestion';
import { SyncRequestOutbox } from '@dentsupply/catalog';
import { ANALYTICS_REDIS } from '../../src/analytics/analytics.module.js';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import { signedInUser, type Actor } from '../support/clinics.js';
import { listFromText } from '../support/lists.js';
import {
  anonSearch,
  freshIp,
  seedWorld,
  visitorCookieOf,
} from '../search/support.js';
import { dashboardWorld, type DashboardWorld } from '../dashboards/support.js';

// Failure of the pieces around the API: private storage (S3/RustFS) and Redis.
// The API never talks to a queue (it writes to database outboxes the worker
// drains) and keeps the anonymous quota in Postgres, so a Redis outage must
// leave every request answered and every record recoverable.

let t: TestApp;
let redis: Redis;
let w: DashboardWorld;
let pro: Actor;

beforeAll(async () => {
  t = await createTestApp();
  redis = t.app.get<Redis>(ANALYTICS_REDIS);
});
afterAll(async () => {
  await t.close();
});
beforeEach(async () => {
  await resetDatabase(t.prisma);
  t.storage.objects.clear();
  t.storage.failing = {};
  t.clock.reset();
  w = await dashboardWorld(t);
  pro = await signedInUser(t, { name: 'Dra. Dueña' });
});

const lists = () => t.prisma.productList.count();
const requests = () => t.prisma.listProcessingRequest.count();

describe('Almacenamiento privado caído', () => {
  it('al subir un archivo responde 503 claro y no deja registros a medias; al volver, se puede reintentar', async () => {
    t.storage.failing.put = true;
    const file = Buffer.from('descripcion,cantidad\nguantes,2\n');
    const res = await pro
      .req('post', '/lists')
      .attach('file', file, 'pedido.csv');
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('STORAGE_UNAVAILABLE');
    expect(res.body.message).toContain('Inténtalo de nuevo');
    expect(JSON.stringify(res.body)).not.toMatch(
      /storage put failed|s3|bucket/i,
    );
    expect(await lists()).toBe(0);
    expect(await requests()).toBe(0);
    expect(t.storage.objects.size).toBe(0);

    t.storage.failing.put = false;
    await pro
      .req('post', '/lists')
      .attach('file', file, 'pedido.csv')
      .expect(201);
    expect(await lists()).toBe(1);
    expect(t.storage.objects.size).toBe(1);
  });

  it('al pegar texto responde 503 y no guarda nada', async () => {
    t.storage.failing.put = true;
    const res = await pro.req('post', '/lists/text', { text: 'guantes - 2' });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('STORAGE_UNAVAILABLE');
    expect(await lists()).toBe(0);
    expect(await requests()).toBe(0);
    t.storage.failing.put = false;
    await pro.req('post', '/lists/text', { text: 'guantes - 2' }).expect(201);
  });

  it('al descargar el original responde 503 claro, la lista queda intacta y vuelve a funcionar', async () => {
    const id = await listFromText(pro, t, 'guantes - 2');
    t.storage.failing.sign = true;
    const res = await pro.req('get', `/lists/${id}/file`);
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('STORAGE_UNAVAILABLE');
    expect(await lists()).toBe(1);
    t.storage.failing.sign = false;
    const ok = await pro.req('get', `/lists/${id}/file`).expect(200);
    expect(ok.body.url).toContain(id);
  });

  it('confirmar no depende del almacenamiento: con el almacenamiento caído la versión se congela completa', async () => {
    const id = await listFromText(pro, t, 'guantes - 2\nresina - 1');
    t.storage.failing = { get: true, put: true, delete: true, sign: true };
    const res = await pro.req('post', `/lists/${id}/confirm`).expect(201);
    expect(res.body.version).toMatchObject({ number: 1, itemCount: 2 });
    expect(await t.prisma.productListVersion.count()).toBe(1);
    expect(await t.prisma.productListVersionItem.count()).toBe(2);
    expect(
      (await t.prisma.productList.findUniqueOrThrow({ where: { id } })).status,
    ).toBe('CONFIRMED');
  });

  it('borrar una lista con el almacenamiento caído la borra igual y deja el archivo pendiente de borrar', async () => {
    const id = await listFromText(pro, t, 'guantes - 2');
    t.storage.failing.delete = true;
    await pro.req('delete', `/lists/${id}`).expect(204);
    expect(await lists()).toBe(0);
    expect(await t.prisma.storageDeletion.count()).toBe(1);
  });
});

describe('Redis o la cola caídos', () => {
  const sync = (actor: Actor) =>
    actor.req(
      'post',
      `/suppliers/${w.supplierId}/integrations/${w.sourceId}/sync`,
    );

  /** A queue client that is down: every hand-over fails. */
  const down = () => Promise.reject(new Error('redis down'));

  beforeEach(() => {
    // Analytics is the only Redis client of the API: take it down too.
    redis.disconnect();
  });
  afterAll(async () => {
    if (redis.status !== 'ready') await redis.connect().catch(() => undefined);
  });

  it('subir una lista responde 201 y la solicitud queda pendiente (el worker la encolará cuando haya cola)', async () => {
    await pro.req('post', '/lists/text', { text: 'guantes - 2' }).expect(201);
    expect(await lists()).toBe(1);
    const outbox = new ListProcessingOutbox(t.prisma);
    // The hand-over to the queue fails: the request is NOT marked as delivered.
    await expect(outbox.drain(down)).rejects.toThrow('redis down');
    expect(
      await t.prisma.listProcessingRequest.count({
        where: { enqueuedAt: null },
      }),
    ).toBe(1);
    // The queue comes back: the same request is delivered, once.
    const delivered: string[] = [];
    expect(
      await outbox.drain((r) => {
        delivered.push(r.id);
        return Promise.resolve();
      }),
    ).toBe(1);
    expect(delivered).toHaveLength(1);
    expect(await outbox.drain(() => Promise.resolve())).toBe(0);
  });

  it('confirmar responde 201 y la búsqueda de la versión queda pendiente hasta que la cola vuelva', async () => {
    await seedWorld(t);
    const id = await listFromText(pro, t, 'resina ejemplo flow a2 - 2');
    await pro.req('post', `/lists/${id}/confirm`).expect(201);
    const outbox = new VersionSearchOutbox(t.prisma);
    await expect(outbox.drain(down)).rejects.toThrow('redis down');
    expect(
      await t.prisma.versionSearchRequest.count({
        where: { enqueuedAt: null },
      }),
    ).toBe(1);
    expect(await outbox.drain(() => Promise.resolve())).toBe(1);
    expect(await t.prisma.productListVersion.count()).toBe(1);
  });

  it('"Sincronizar ahora" responde 202, queda una solicitud pendiente y un reintento no la duplica', async () => {
    const first = await sync(w.owner).expect(202);
    expect(first.body.outcome).toBe('QUEUED');
    const outbox = new SyncRequestOutbox(t.prisma);
    await expect(outbox.drain(down)).rejects.toThrow('redis down');
    expect(
      await t.prisma.syncRequest.count({ where: { enqueuedAt: null } }),
    ).toBe(1);
    // The person presses the button again while the queue is down.
    const again = await sync(w.manager).expect(202);
    expect(again.body.outcome).toBe('ALREADY_QUEUED');
    expect(await t.prisma.syncRequest.count()).toBe(1);
    expect(await outbox.drain(() => Promise.resolve())).toBe(1);
  });
});

describe('Cuota anónima con Redis caído', () => {
  it('vive en Postgres: la cuota anónima se sigue aplicando y la búsqueda con sesión no se afecta', async () => {
    await seedWorld(t);
    redis.disconnect();
    try {
      const ip = freshIp();
      const first = await anonSearch(t, { query: 'resina' }, { ip });
      expect(first.status).toBe(200);
      const cookie = visitorCookieOf(first)!;
      const second = await anonSearch(
        t,
        { query: 'anestesia' },
        { ip, cookie },
      );
      expect(second.status).toBe(200);
      expect(second.body.quota).toEqual({ limit: 2, remaining: 0 });
      // The limit is never bypassed because Redis is gone.
      const third = await anonSearch(t, { query: 'guantes' }, { ip, cookie });
      expect(third.status).toBe(403);
      expect(third.body.code).toBe('QUOTA_EXHAUSTED');
      expect(third.body.results).toBeUndefined();
      // A new visitor on the same network is capped by the stored counters.
      expect(
        (await t.prisma.anonymousVisitor.findFirstOrThrow()).consumedCount,
      ).toBe(2);
      // Logged-in searches are unaffected.
      const logged = await pro
        .req('post', '/search', { query: 'resina' })
        .expect(200);
      expect(logged.body.results.length).toBeGreaterThan(0);
    } finally {
      await redis.connect().catch(() => undefined);
    }
  });
});
