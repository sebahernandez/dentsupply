import { afterAll, beforeAll, describe, it } from 'vitest';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import { ISOLATION_ENDPOINTS } from './endpoints.js';
import { assertIsolated, buildWorld, type IsolationWorld } from './harness.js';

describe('HU-015 Privacidad', () => {
  let t: TestApp;
  let world: IsolationWorld;
  beforeAll(async () => {
    t = await createTestApp();
    await resetDatabase(t.prisma);
    world = await buildWorld(t);
  });
  afterAll(async () => {
    await t.close();
  });

  describe('Prueba de aislamiento', () => {
    it.each(
      ISOLATION_ENDPOINTS.map(
        (endpoint) => [endpoint.route, endpoint] as const,
      ),
    )('%s', async (_route, endpoint) => {
      await assertIsolated(endpoint, world);
    });
  });
});
