import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Redis } from 'ioredis';
import {
  AppearanceRecorder,
  WeekCloser,
  weekStartOf,
  type AnalyticsRedis,
} from '@dentsupply/catalog';
import { ANALYTICS_REDIS } from '../../src/analytics/analytics.module.js';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import { CatalogSeeder } from '../support/catalog.js';
import { signedInUser, type Actor } from '../support/clinics.js';
import { DAY_MS } from '../support/clock.js';
import { anonSearch, freshIp, visitorCookieOf } from '../search/support.js';
import { listFromText, runSearches } from '../support/lists.js';
import { dashboardWorld, type DashboardWorld } from './support.js';

let t: TestApp;
let w: DashboardWorld;
/** The client under test (fails fast) and a plain one to inspect Redis. */
let appRedis: Redis;
let redis: Redis;

async function appRedisReady() {
  for (let i = 0; i < 100 && appRedis.status !== 'ready'; i += 1) {
    if (appRedis.status === 'end' || appRedis.status === 'wait') {
      await appRedis.connect().catch(() => undefined);
    }
    await new Promise((r) => setTimeout(r, 30));
  }
}

/**
 * Counting is fire and forget, so the tests observe it through the recorder
 * itself: every `record` and `flagIncomplete` call is tracked and `idle()`
 * resolves once all of them (and any they trigger) have settled. No sleeps.
 */
const tracked: Promise<unknown>[] = [];
async function idle(): Promise<void> {
  let done = 0;
  while (done < tracked.length) {
    const batch = tracked.slice(done);
    done += batch.length;
    await Promise.allSettled(batch);
  }
}

beforeAll(async () => {
  t = await createTestApp();
  const recorder = t.app.get(AppearanceRecorder);
  for (const method of ['record', 'flagIncomplete'] as const) {
    const original = recorder[method].bind(recorder) as (
      ...args: unknown[]
    ) => Promise<unknown>;
    (recorder as unknown as Record<string, unknown>)[method] = (
      ...args: unknown[]
    ) => {
      const running = original(...args);
      tracked.push(running);
      return running;
    };
  }
  appRedis = t.app.get<Redis>(ANALYTICS_REDIS);
  redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379');
  await appRedisReady();
});
afterAll(async () => {
  redis.disconnect();
  await t.close();
});
beforeEach(async () => {
  await appRedisReady();
  await clearRedis();
  await resetDatabase(t.prisma);
  t.mailer.clear();
  t.clock.reset();
  w = await dashboardWorld(t);
  const seeder = new CatalogSeeder(t.prisma);
  await seeder.loadCanonical();
  await seeder.publish(w.sourceId, [
    { id: 'a-1', title: 'Resina Ejemplo Flow A2 jeringa 4 g', price: '10000' },
    { id: 'a-2', title: 'Resina Ejemplo Flow A3 jeringa 4 g', price: '10100' },
  ]);
});

async function clearRedis() {
  const keys = await redis.keys('analytics:*');
  if (keys.length > 0) await redis.del(...keys);
}

/** Sequential: parallel sign-ups race on the shared in-memory mailer. */
async function professional(n: number): Promise<Actor[]> {
  const people: Actor[] = [];
  for (let i = 0; i < n; i += 1) {
    people.push(await signedInUser(t, { name: `Profesional ${i}` }));
  }
  return people;
}

const searchAs = (actor: Actor, query = 'resina') =>
  actor.req('post', '/search', { query }).expect(200);

/** Counting is fire and forget: wait until every count has settled. */
async function settled(expected: number) {
  await idle();
  const hashes = await redis.keys('analytics:cnt:*:p');
  const total = (
    await Promise.all(hashes.map((k) => redis.hgetall(k)))
  ).flatMap((h) => Object.values(h).map(Number));
  expect(total.reduce((a, b) => a + b, 0)).toBeGreaterThanOrEqual(expected);
}

const closer = () =>
  new WeekCloser({
    redis: redis as unknown as AnalyticsRedis,
    prisma: t.prisma,
    clock: t.clock,
  });

const analytics = async () =>
  (
    await w.viewer
      .req('get', `/suppliers/${w.supplierId}/analytics`)
      .expect(200)
  ).body;

describe('HU-055 Analítica agregada', () => {
  it('cuenta apariciones de búsquedas interactivas y las muestra con 5 o más personas distintas', async () => {
    const people = await professional(5);
    for (const p of people) await searchAs(p);
    await settled(10);
    t.clock.advance(3 * DAY_MS);
    const closed = await closer().closeFinishedWeeks();
    expect(closed.weeksClosed).toHaveLength(1);

    const view = await analytics();
    const last = view.total.at(-1);
    expect(view.total).toHaveLength(12);
    // The current week is not over: in progress, no numbers.
    expect(view.openWeek).toEqual({
      weekStart: weekStartOf(t.clock.now()),
      status: 'IN_PROGRESS',
    });
    expect(view.weeks).not.toContain(view.openWeek.weekStart);
    expect(last).toMatchObject({ status: 'OK', appearances: 10 });
    expect(view.publications).toHaveLength(2);
    expect(view.publications[0].weeks.at(-1)).toMatchObject({
      status: 'OK',
      appearances: 5,
    });
  });

  it('con menos de 5 personas distintas devuelve "bajo el umbral" y ninguna cifra, también en el total', async () => {
    const people = await professional(4);
    for (const p of people) await searchAs(p);
    // The same person again does not make a fifth one.
    await searchAs(people[0]!);
    await settled(10);
    t.clock.advance(3 * DAY_MS);
    await closer().closeFinishedWeeks();
    const view = await analytics();
    expect(view.total.at(-1)).toEqual({
      weekStart: expect.any(String),
      status: 'BELOW_THRESHOLD',
    });
    for (const publication of view.publications) {
      expect(publication.weeks.at(-1).status).toBe('BELOW_THRESHOLD');
      expect(JSON.stringify(publication.weeks.at(-1))).not.toMatch(
        /appearances/,
      );
    }
  });

  it('cuenta también visitantes anónimos, pero no cuentas de proveedor', async () => {
    const people = await professional(4);
    for (const p of people) await searchAs(p);
    const anon = await anonSearch(
      t,
      { query: 'resina' },
      { ip: freshIp() },
    ).expect(200);
    expect(visitorCookieOf(anon)).not.toBeNull();
    await settled(10);
    // A SUPPLIER account (not counted) searching adds nothing.
    await w.owner.req('post', '/search', { query: 'resina' }).expect(200);
    await idle();
    t.clock.advance(3 * DAY_MS);
    await closer().closeFinishedWeeks();
    const view = await analytics();
    expect(view.total.at(-1)).toMatchObject({ status: 'OK', appearances: 10 });
  });

  it('no guarda usuario, consulta, IP, hora ni región: solo contadores y HyperLogLog anónimo', async () => {
    const [p] = await professional(1);
    await searchAs(p!, 'resina ejemplo');
    await settled(2);
    const keys = await redis.keys('analytics:*');
    const dump = JSON.stringify({
      keys,
      counters: await Promise.all(
        keys.filter((k) => k.includes(':cnt:')).map((k) => redis.hgetall(k)),
      ),
    });
    expect(dump).not.toContain(p!.userId);
    expect(dump).not.toContain(p!.email);
    expect(dump).not.toMatch(/resina ejemplo/i);
    t.clock.advance(3 * DAY_MS);
    await closer().closeFinishedWeeks();
    // Closing deletes the HyperLogLogs, the counters and the weekly salt.
    expect(await redis.keys('analytics:*')).toEqual([]);
    const columns = await t.prisma.$queryRaw<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns
      WHERE table_name IN ('publication_week_stats', 'supplier_week_stats')`;
    expect(columns.map((c) => c.column_name).sort()).toEqual(
      [
        'appearances',
        'distinctPeople',
        'publicationId',
        'supplierId',
        'supplierId',
        'weekStart',
        'weekStart',
        'appearances',
        'distinctPeople',
      ].sort(),
    );
  });

  it('la respuesta nunca trae ids de usuario, correos, consultas, IP ni contenido de listas', async () => {
    const people = await professional(5);
    for (const p of people) await searchAs(p, 'resina');
    const ip = freshIp();
    const anon = await anonSearch(t, { query: 'resina' }, { ip }).expect(200);
    const visitorCookie = visitorCookieOf(anon)!;
    // A private list with a distinctive line, searched by one of the people.
    const listId = await listFromText(
      people[0]!,
      t,
      'GUANTES-PRIVADOS-777 - 3',
      'Lista secreta del consultorio',
    );
    await people[0]!.req('post', `/lists/${listId}/confirm`).expect(201);
    await runSearches(t);
    await settled(10);
    t.clock.advance(3 * DAY_MS);
    await closer().closeFinishedWeeks();

    const raw = (
      await w.viewer
        .req('get', `/suppliers/${w.supplierId}/analytics`)
        .expect(200)
    ).text;
    for (const p of people) {
      expect(raw).not.toContain(p.userId);
      expect(raw).not.toContain(p.email);
      expect(raw).not.toContain(p.name);
    }
    expect(raw).not.toContain(w.owner.userId);
    expect(raw).not.toContain(w.owner.email);
    expect(raw).not.toContain(ip);
    expect(raw).not.toContain(
      decodeURIComponent(visitorCookie.split('=')[1] ?? ''),
    );
    expect(raw).not.toMatch(/GUANTES-PRIVADOS|Lista secreta|consultorio/i);
    expect(raw).not.toMatch(/"(query|queryText|userId|email|ip|visitorId)"/);
    // Only the aggregated shape is exposed.
    const body = JSON.parse(raw) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(
      ['openWeek', 'publications', 'total', 'weeks'].sort(),
    );
    // And the private list search added no appearance.
    expect((body.total as { appearances?: number }[]).at(-1)?.appearances).toBe(
      12,
    );
  });

  it('si Redis falla la búsqueda sigue respondiendo y la semana queda "incompleta"', async () => {
    const people = await professional(5);
    appRedis.disconnect();
    try {
      for (const p of people) {
        const res = await searchAs(p);
        expect(res.body.results.length).toBeGreaterThan(0);
      }
      await idle();
    } finally {
      await appRedisReady();
    }
    expect(
      await t.prisma.analyticsWeek.count({ where: { incomplete: true } }),
    ).toBe(1);
    t.clock.advance(3 * DAY_MS);
    const view = await analytics();
    expect(view.total.at(-1).status).toBe('INCOMPLETE');
  });

  it('solo proveedores con suscripción vigente y un permiso de lectura lo ven', async () => {
    await w.viewer
      .req('get', `/suppliers/${w.supplierId}/analytics`)
      .expect(200);
    await w.other
      .req('get', `/suppliers/${w.supplierId}/analytics`)
      .expect(404);
    t.clock.advance(400 * DAY_MS);
    await w.owner
      .req('get', `/suppliers/${w.supplierId}/analytics`)
      .expect(403);
  });
});
