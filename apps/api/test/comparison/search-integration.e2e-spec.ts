import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import { signedInUser, type Actor } from '../support/clinics.js';
import { listFromText, runSearches } from '../support/lists.js';
import { seedWorld } from '../search/support.js';

/**
 * HU-045: the search stored in a version carries the REGISTERED supplier id
 * of every offer, so the comparison groups by it and never by display name.
 */
describe('Comparación sobre la búsqueda real de una versión (HU-021, HU-045)', () => {
  let t: TestApp;
  let owner: Actor;

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDatabase(t.prisma);
    t.storage.objects.clear();
    await seedWorld(t);
    owner = await signedInUser(t, { name: 'Dra. Dueña' });
  });

  it('la búsqueda guardada incluye supplierId, código y marca, y la comparación corre sobre ella', async () => {
    const id = await listFromText(owner, t, 'Resina Ejemplo Flow A2 - 2 cajas');
    await owner.req('post', `/lists/${id}/confirm`).expect(201);
    await runSearches(t);

    const version = (
      await owner.req('get', `/lists/${id}/versions/1`).expect(200)
    ).body.version;
    const offers = version.items[0].search.view.results.flatMap(
      (r: { offers: Record<string, unknown>[] }) => r.offers,
    );
    expect(offers.length).toBeGreaterThan(0);
    const suppliers = await t.prisma.supplier.findMany();
    for (const offer of offers) {
      expect(suppliers.map((s) => s.id)).toContain(offer.supplierId);
      expect(offer).toHaveProperty('code');
      expect(offer).toHaveProperty('brand');
    }

    const res = await owner
      .req('post', `/lists/${id}/versions/1/comparisons`)
      .expect(201);
    const item = res.body.run.items[0];
    expect(item.searchState).toBe('SEARCHED');
    expect(item.offers.length).toBeGreaterThan(0);
    for (const offer of item.offers) {
      expect(suppliers.map((s) => s.id)).toContain(offer.supplierId);
    }
    // Nada de lo comparado salió del catálogo en vivo: borrarlo no cambia la ejecución.
    const first = res.body.run;
    await t.prisma.offer.deleteMany();
    const again = await owner
      .req('get', `/lists/${id}/comparisons/${first.id}`)
      .expect(200);
    expect(again.body.run).toEqual(first);
  });
});
