import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestApp, type TestApp } from '../support/app.js';
import { ISOLATION_ENDPOINTS } from './endpoints.js';
import { PRIVATE_KINDS } from './harness.js';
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

  it('toda ruta privada de un profesional declara casos para proveedor, ADMIN de clínica y staff (HU-060)', () => {
    const missing = ISOLATION_ENDPOINTS.filter(
      (e) =>
        PRIVATE_KINDS.includes(e.kind) &&
        (e.privateCases?.supplier === undefined ||
          e.privateCases.clinicAdmin === undefined ||
          e.privateCases.staff === undefined),
    ).map((e) => e.route);
    expect(
      missing,
      'Private route(s) without privateCases for supplier, clinicAdmin and staff in test/isolation/endpoints.ts.',
    ).toEqual([]);
  });

  it('el staff recibe 404 (nunca datos) en todo recurso privado declarado', () => {
    const wrong = ISOLATION_ENDPOINTS.filter(
      (e) =>
        PRIVATE_KINDS.includes(e.kind) &&
        e.privateCases !== undefined &&
        e.privateCases.staff !== 404 &&
        e.privateCases.staff !== 'own-data',
    ).map((e) => `${e.route} -> ${String(e.privateCases?.staff)}`);
    expect(wrong).toEqual([]);
  });
});
