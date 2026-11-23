import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../support/app.js';
import { ISOLATION_ENDPOINTS } from './endpoints.js';
import { PUBLIC_ROUTES } from './public-routes.js';
import { discoverRoutes } from './routes.js';

describe('Cobertura de la suite de aislamiento', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  it('toda ruta de controlador está registrada en el arnés o marcada como pública', () => {
    const registered = new Set(ISOLATION_ENDPOINTS.map((e) => e.route));
    const allowed = new Set(Object.keys(PUBLIC_ROUTES));
    const unclassified = discoverRoutes(t.app).filter(
      (route) => !registered.has(route) && !allowed.has(route),
    );
    expect(
      unclassified,
      'New route(s) without isolation coverage. Register them in test/isolation/endpoints.ts ' +
        'or, if truly public/credential-bound, list them with a reason in test/isolation/public-routes.ts.',
    ).toEqual([]);
  });

  it('el registro no contiene rutas que ya no existen ni duplicados', () => {
    const discovered = new Set(discoverRoutes(t.app));
    const registered = ISOLATION_ENDPOINTS.map((e) => e.route);
    expect(registered.filter((route) => !discovered.has(route))).toEqual([]);
    expect(
      Object.keys(PUBLIC_ROUTES).filter((r) => !discovered.has(r)),
    ).toEqual([]);
    expect(new Set(registered).size).toBe(registered.length);
    expect(registered.filter((r) => r in PUBLIC_ROUTES)).toEqual([]);
  });
});
