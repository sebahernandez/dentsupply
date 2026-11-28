import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  WEB_ORIGIN,
  createTestApp,
  resetDatabase,
  type TestApp,
} from '../support/app.js';
import { signedInUser, type Actor } from '../support/clinics.js';
import { createPublicSource } from '../support/public-indexing.js';
import { platformAdmin } from '../support/suppliers.js';

const HOST = 'tienda.publica.test';

describe('Límite del cuerpo JSON', () => {
  let t: TestApp;
  let admin: Actor;
  let sourceId: string;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDatabase(t.prisma);
    admin = await platformAdmin(t);
    ({ sourceId } = await createPublicSource(t, {
      status: 'PENDING_VERIFICATION',
    }));
  });

  it('el límite de 1 MB solo rige para la lista de URLs: cualquier otra ruta rechaza más de 100 KB', async () => {
    const big = 'x'.repeat(150_000);
    // Anonymous route.
    const search = await t
      .http()
      .post('/search')
      .set('Origin', WEB_ORIGIN)
      .send({ query: big });
    expect(search.status).toBe(413);
    // Authenticated PUT and POST routes of the staff.
    await admin
      .req('put', `/platform/suppliers/${sourceId}/shopify-app`, {
        clientId: 'a',
        clientSecret: big,
      })
      .expect(413);
    await admin
      .req('post', `/platform/sources/${sourceId}/pause`, { reason: big })
      .expect(413);
  });

  it('la lista de URLs acepta unos 400 KB (5.000 URLs) pero no más de 1 MB', async () => {
    const urls = Array.from(
      { length: 5000 },
      (_, i) => `https://${HOST}/productos/resina-compuesta-${i}`,
    );
    expect(JSON.stringify({ urls }).length).toBeGreaterThan(200_000);
    const ok = await admin
      .req('put', `/platform/sources/${sourceId}/urls`, { urls })
      .expect(200);
    expect(ok.body.urls).toHaveLength(5000);
    const tooBig = await admin.req(
      'put',
      `/platform/sources/${sourceId}/urls`,
      {
        urls: ['x'.repeat(1_100_000)],
      },
    );
    expect(tooBig.status).toBe(413);
  });

  it('un usuario sin rol tampoco puede usar el límite mayor: la ruta sigue siendo del staff', async () => {
    const other = await signedInUser(t, { name: 'Sin rol' });
    const res = await other
      .req('put', `/platform/sources/${sourceId}/urls`, { urls: [] })
      .expect(404);
    expect(res.status).toBe(404);
  });
});
