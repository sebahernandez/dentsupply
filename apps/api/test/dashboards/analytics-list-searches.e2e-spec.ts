import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Redis } from 'ioredis';
import { ANALYTICS_REDIS } from '../../src/analytics/analytics.module.js';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import { signedInUser, type Actor } from '../support/clinics.js';
import { listFromText, runSearches } from '../support/lists.js';
import { seedWorld } from '../search/support.js';

/** HU-055: only interactive HU-001 searches count as appearances. */
describe('HU-055 Las búsquedas de ítems de listas no cuentan apariciones', () => {
  let t: TestApp;
  let appRedis: Redis;
  let redis: Redis;
  let owner: Actor;

  beforeAll(async () => {
    t = await createTestApp();
    appRedis = t.app.get<Redis>(ANALYTICS_REDIS);
    redis = new Redis(process.env.REDIS_URL ?? 'redis://localhost:6379');
    for (let i = 0; i < 100 && appRedis.status !== 'ready'; i += 1) {
      await new Promise((r) => setTimeout(r, 30));
    }
  });
  afterAll(async () => {
    redis.disconnect();
    await t.close();
  });
  beforeEach(async () => {
    const keys = await redis.keys('analytics:*');
    if (keys.length > 0) await redis.del(...keys);
    await resetDatabase(t.prisma);
    t.storage.objects.clear();
    await seedWorld(t);
    owner = await signedInUser(t, { name: 'Dra. Dueña' });
  });

  const analyticsKeys = () => redis.keys('analytics:*');

  it('ni la búsqueda de una versión, ni su refresco, ni el reintento suman apariciones o personas distintas; una búsqueda interactiva sí', async () => {
    const id = await listFromText(
      owner,
      t,
      'Resina Ejemplo Flow A2 - 2\nResina Ejemplo Flow A3 - 1',
    );
    await owner.req('post', `/lists/${id}/confirm`).expect(201);
    const [first] = await runSearches(t);
    expect(first).toMatchObject({ status: 'finished', done: 2 });
    // Refresh and retry run the same background search again.
    await owner
      .req('post', `/lists/${id}/versions/1/refresh-results`, {})
      .expect(202);
    const [again] = await runSearches(t);
    expect(again).toMatchObject({ status: 'finished' });
    await runSearches(t, undefined, { attempt: 2, maxAttempts: 3 });
    // Give any (wrongly) fired fire-and-forget count time to land.
    await new Promise((r) => setTimeout(r, 400));
    expect(await analyticsKeys()).toEqual([]);
    expect(await t.prisma.analyticsWeek.count()).toBe(0);

    // An interactive HU-001 search does count.
    await owner.req('post', '/search', { query: 'resina ejemplo' }).expect(200);
    let keys: string[] = [];
    for (let i = 0; i < 50 && keys.length === 0; i += 1) {
      await new Promise((r) => setTimeout(r, 40));
      keys = await analyticsKeys();
    }
    expect(keys.some((k) => k.includes(':cnt:'))).toBe(true);
    const counters = await Promise.all(
      keys
        .filter((k) => k.includes(':cnt:') && k.endsWith(':p'))
        .map((k) => redis.hgetall(k)),
    );
    const appearances = counters
      .flatMap((c) => Object.values(c).map(Number))
      .reduce((a, b) => a + b, 0);
    expect(appearances).toBeGreaterThan(0);
    const people = await Promise.all(
      keys.filter((k) => k.includes(':hll:')).map((k) => redis.pfcount(k)),
    );
    expect(people.every((n) => n === 1)).toBe(true);
  });
});
