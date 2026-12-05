import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import { signedInUser, type Actor } from '../support/clinics.js';
import {
  compare,
  seedOffer,
  seedVersion,
  supplier,
} from '../support/comparison.js';

describe('HU-044 y HU-045 a través de la API', () => {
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
    owner = await signedInUser(t, { name: 'Dra. Dueña' });
  });

  it('transparencia: cada estrategia muestra proveedores, cobertura y total, y la de menos proveedores la diferencia', async () => {
    const A = supplier('Alfa');
    const B = supplier('Beta');
    const C = supplier('Gamma');
    // Alfa cubre los dos ítems pero más caro; Beta y Gamma, uno cada uno.
    const v = await seedVersion(t, owner, [
      {
        quantity: '1',
        offers: [
          seedOffer(A, { price: '8000' }),
          seedOffer(B, { price: '5000' }),
        ],
      },
      {
        quantity: '1',
        offers: [
          seedOffer(A, { price: '8000' }),
          seedOffer(C, { price: '4000' }),
        ],
      },
    ]);
    const { minCost, minSuppliers } = (await compare(owner, v).expect(201)).body
      .run.strategies;
    expect(minCost.plan).toMatchObject({
      supplierCount: 2,
      knownTotal: '9000',
      coverage: { covered: 2, total: 2 },
    });
    expect(minSuppliers.plan).toMatchObject({
      supplierCount: 1,
      knownTotal: '16000',
      coverage: { covered: 2, total: 2 },
    });
    expect(minSuppliers.versusMinCost).toEqual({
      costDifference: '7000',
      suppliersFewer: 1,
      differentCostedItems: false,
    });
    expect(minSuppliers.approximate).toBe(false);
  });

  it('dos fuentes del mismo proveedor registrado cuentan como un solo proveedor', async () => {
    const A = supplier('Alfa');
    const v = await seedVersion(t, owner, [
      { quantity: '1', offers: [seedOffer(A, { sourceName: 'Shopify' })] },
      {
        quantity: '1',
        offers: [seedOffer(A, { sourceName: 'Sitio público' })],
      },
    ]);
    const { minSuppliers } = (await compare(owner, v).expect(201)).body.run
      .strategies;
    expect(minSuppliers.plan.supplierCount).toBe(1);
  });

  it('mismo nombre pero proveedores registrados distintos son dos proveedores', async () => {
    const one = { ...supplier('Tienda Dental') };
    const two = { ...supplier('Tienda Dental') };
    const v = await seedVersion(t, owner, [
      { quantity: '1', offers: [seedOffer(one)] },
      { quantity: '1', offers: [seedOffer(two)] },
    ]);
    const { minSuppliers } = (await compare(owner, v).expect(201)).body.run
      .strategies;
    expect(minSuppliers.plan.supplierCount).toBe(2);
  });

  it('con más de 20 proveedores candidatos el resultado se rotula aproximado; con 20 es exacto', async () => {
    const make = (n: number) =>
      Array.from({ length: n }, (_, i) => ({
        quantity: '1',
        offers: [seedOffer(supplier(`P${String(i).padStart(2, '0')}`))],
      }));
    const exact = await seedVersion(t, owner, make(20));
    expect(
      (await compare(owner, exact).expect(201)).body.run.strategies.minSuppliers
        .approximate,
    ).toBe(false);
    const over = await seedVersion(t, owner, make(21), { name: 'Grande' });
    const run = (await compare(owner, over).expect(201)).body.run;
    expect(run.strategies.minSuppliers.approximate).toBe(true);
    expect(run.strategies.minSuppliers.plan.coverage).toEqual({
      covered: 21,
      total: 21,
    });
    expect(run.strategies.minCost.approximate).toBe(false);
  });

  it('una oferta en otra moneda no compite ni entra al total; el IVA mezclado y el despacho se advierten sin aplicar tasas', async () => {
    const A = supplier('Alfa');
    const B = supplier('Beta');
    const v = await seedVersion(t, owner, [
      {
        quantity: '1',
        offers: [
          seedOffer(A, {
            price: '10000',
            taxStatus: 'INCLUDED',
            shipping: '3000',
          }),
          seedOffer(B, { price: '5', currency: 'USD' }),
        ],
      },
      {
        quantity: '1',
        offers: [seedOffer(A, { price: '2000', taxStatus: 'EXCLUDED' })],
      },
    ]);
    const { minCost } = (await compare(owner, v).expect(201)).body.run
      .strategies;
    expect(minCost.plan.knownTotal).toBe('12000');
    expect(minCost.plan.warnings).toContainEqual({
      code: 'MIXED_TAX',
      statuses: ['EXCLUDED', 'INCLUDED'],
    });
    expect(minCost.plan.suppliers[0].shipping).toBe('TO_CONFIRM_WITH_SUPPLIER');
    expect(JSON.stringify(minCost.plan)).not.toContain('3000');
  });
});
