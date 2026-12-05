import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import {
  addMember,
  createClinic,
  signedInUser,
  type Actor,
} from '../support/clinics.js';
import {
  compare,
  seedOffer,
  seedVersion,
  supplier,
  type SeedOffer,
} from '../support/comparison.js';

describe('HU-047 Ajuste', () => {
  let t: TestApp;
  let owner: Actor;
  let admin: Actor;
  const A = supplier('Alfa');
  const B = supplier('Beta');

  beforeAll(async () => {
    t = await createTestApp();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(async () => {
    await resetDatabase(t.prisma);
    owner = await signedInUser(t, { name: 'Dra. Dueña' });
    admin = await signedInUser(t, { name: 'Dr. Admin' });
    const clinicId = await createClinic(admin);
    await addMember(t, admin, clinicId, owner, 'MEMBER');
  });

  interface World {
    listId: string;
    itemIds: string[];
    runId: string;
    a1: SeedOffer;
    b1: SeedOffer;
    b2: SeedOffer;
    possible: SeedOffer;
    usd: SeedOffer;
    run: { id: string };
  }

  // Item 1: Alfa 9.000 / Beta 9.800 (+ a POSSIBLE and a USD offer that never
  // compete). Item 2: only Beta 5.000. One box each.
  const world = async (): Promise<World> => {
    const a1 = seedOffer(A, { price: '9000' });
    const b1 = seedOffer(B, { price: '9800' });
    const b2 = seedOffer(B, { price: '5000' });
    const possible = seedOffer(A, { level: 'POSSIBLE', price: '100' });
    const usd = seedOffer(B, { price: '3', currency: 'USD' });
    const v = await seedVersion(t, owner, [
      { quantity: '1', offers: [a1, b1, possible, usd] },
      { quantity: '1', offers: [b2] },
    ]);
    const run = (await compare(owner, v).expect(201)).body.run;
    return { ...v, runId: run.id, a1, b1, b2, possible, usd, run };
  };

  const sel = (w: World, ...rest: string[]) =>
    [`/lists/${w.listId}/comparisons/${w.runId}/selection`, ...rest].join('/');

  it('crea una selección desde la estrategia de menos proveedores y la ejecución sigue intacta', async () => {
    const w = await world();
    const before = (
      await owner
        .req('get', `/lists/${w.listId}/comparisons/${w.runId}`)
        .expect(200)
    ).body.run;
    const res = await owner
      .req('post', sel(w), { strategy: 'MIN_SUPPLIERS' })
      .expect(201);
    const s = res.body.selection;
    expect(s).toMatchObject({
      startStrategy: 'MIN_SUPPLIERS',
      version: 1,
      supplierCount: 1,
      coverage: { covered: 2, total: 2 },
      knownTotal: '14800',
    });
    expect(
      s.lines.map((l: { supplierName: string }) => l.supplierName),
    ).toEqual(['Beta', 'Beta']);
    expect(s.lines.every((l: { adjusted: boolean }) => !l.adjusted)).toBe(true);
    const after = (
      await owner
        .req('get', `/lists/${w.listId}/comparisons/${w.runId}`)
        .expect(200)
    ).body.run;
    expect(after).toEqual(before);
  });

  it('solo una selección por ejecución: se ofrece reiniciarla, no se crea una segunda', async () => {
    const w = await world();
    await owner.req('post', sel(w), { strategy: 'MIN_SUPPLIERS' }).expect(201);
    const refused = await owner
      .req('post', sel(w), { strategy: 'MIN_COST' })
      .expect(409);
    expect(refused.body.code).toBe('SELECTION_EXISTS');
    const restarted = await owner
      .req('post', sel(w), { strategy: 'MIN_COST', replaceExisting: true })
      .expect(200);
    expect(restarted.body.selection).toMatchObject({
      startStrategy: 'MIN_COST',
      version: 2,
      supplierCount: 2,
      knownTotal: '14000',
    });
    expect(await t.prisma.comparisonSelection.count()).toBe(1);
  });

  it('cambiar el proveedor de un ítem recalcula al instante y marca la línea como ajustada', async () => {
    const w = await world();
    await owner.req('post', sel(w), { strategy: 'MIN_COST' }).expect(201);
    const res = await owner
      .req('put', sel(w, 'items', w.itemIds[0] as string), {
        version: 1,
        publicationId: w.b1.publicationId,
      })
      .expect(200);
    const s = res.body.selection;
    expect(s).toMatchObject({
      version: 2,
      supplierCount: 1,
      knownTotal: '14800',
      coverage: { covered: 2, total: 2 },
    });
    expect(s.suppliers).toEqual([
      expect.objectContaining({
        supplierName: 'Beta',
        itemCount: 2,
        subtotal: '14800',
        shipping: 'TO_CONFIRM_WITH_SUPPLIER',
      }),
    ]);
    expect(s.lines[0]).toMatchObject({
      adjusted: true,
      publicationId: w.b1.publicationId,
      suggestedPublicationId: w.a1.publicationId,
    });
    expect(s.lines[1].adjusted).toBe(false);
    // La lectura recalcula lo mismo.
    const read = await owner.req('get', sel(w)).expect(200);
    expect(read.body.selection).toEqual(s);
  });

  it('dejar un ítem sin asignar lo saca de los subtotales y baja la cobertura', async () => {
    const w = await world();
    await owner.req('post', sel(w), { strategy: 'MIN_COST' }).expect(201);
    const res = await owner
      .req('put', sel(w, 'items', w.itemIds[1] as string), {
        version: 1,
        publicationId: null,
      })
      .expect(200);
    expect(res.body.selection).toMatchObject({
      coverage: { covered: 1, total: 2 },
      knownTotal: '9000',
      supplierCount: 1,
    });
    expect(res.body.selection.lines[1]).toMatchObject({
      publicationId: null,
      adjusted: true,
      unassignedReason: 'LEFT_UNASSIGNED',
    });
  });

  it.each([
    [
      'una POSSIBLE no aprobada',
      (w: World) => w.possible.publicationId,
      'NOT_ELIGIBLE_IN_RUN',
    ],
    [
      'una oferta que no estaba en la ejecución',
      () => randomUUID(),
      'NOT_ELIGIBLE_IN_RUN',
    ],
    [
      'una oferta en otra moneda',
      (w: World) => w.usd.publicationId,
      'OTHER_CURRENCY',
    ],
  ])('rechaza asignar %s', async (_name, pick, reason) => {
    const w = await world();
    await owner.req('post', sel(w), { strategy: 'MIN_COST' }).expect(201);
    const res = await owner
      .req('put', sel(w, 'items', w.itemIds[0] as string), {
        version: 1,
        publicationId: pick(w),
      })
      .expect(409);
    expect(res.body).toMatchObject({ code: 'OFFER_NOT_ASSIGNABLE', reason });
    const current = await t.prisma.comparisonSelection.findFirstOrThrow();
    expect(current.version).toBe(1);
  });

  it('una oferta de otro ítem tampoco se puede asignar', async () => {
    const w = await world();
    await owner.req('post', sel(w), { strategy: 'MIN_COST' }).expect(201);
    await owner
      .req('put', sel(w, 'items', w.itemIds[0] as string), {
        version: 1,
        publicationId: w.b2.publicationId,
      })
      .expect(409);
  });

  it('volver a la sugerencia por ítem o reiniciar quita la marca de ajuste', async () => {
    const w = await world();
    await owner.req('post', sel(w), { strategy: 'MIN_COST' }).expect(201);
    await owner
      .req('put', sel(w, 'items', w.itemIds[0] as string), {
        version: 1,
        publicationId: w.b1.publicationId,
      })
      .expect(200);
    await owner
      .req('put', sel(w, 'items', w.itemIds[1] as string), {
        version: 2,
        publicationId: null,
      })
      .expect(200);
    const one = await owner
      .req('post', sel(w, 'items', w.itemIds[0] as string, 'suggestion'), {
        version: 3,
      })
      .expect(200);
    expect(one.body.selection.lines[0]).toMatchObject({
      adjusted: false,
      publicationId: w.a1.publicationId,
    });
    expect(one.body.selection.lines[1].adjusted).toBe(true);
    const all = await owner
      .req('post', sel(w, 'reset'), { version: 4 })
      .expect(200);
    expect(
      all.body.selection.lines.every((l: { adjusted: boolean }) => !l.adjusted),
    ).toBe(true);
    expect(all.body.selection).toMatchObject({
      knownTotal: '14000',
      coverage: { covered: 2, total: 2 },
    });
  });

  it('las cantidades son fijas: cambiarlas se rechaza y pide una versión nueva', async () => {
    const w = await world();
    await owner.req('post', sel(w), { strategy: 'MIN_COST' }).expect(201);
    const res = await owner
      .req('put', sel(w, 'items', w.itemIds[0] as string), {
        version: 1,
        publicationId: w.a1.publicationId,
        quantity: 50,
      })
      .expect(409);
    expect(res.body.code).toBe('QUANTITY_FIXED');
    expect(
      (await t.prisma.comparisonSelection.findFirstOrThrow()).version,
    ).toBe(1);
  });

  it('el conflicto entre pestañas avisa y conserva el cambio de la primera', async () => {
    const w = await world();
    await owner.req('post', sel(w), { strategy: 'MIN_COST' }).expect(201);
    const first = await owner
      .req('put', sel(w, 'items', w.itemIds[0] as string), {
        version: 1,
        publicationId: w.b1.publicationId,
      })
      .expect(200);
    const second = await owner
      .req('put', sel(w, 'items', w.itemIds[1] as string), {
        version: 1,
        publicationId: null,
      })
      .expect(409);
    expect(second.body.code).toBe('SELECTION_CHANGED');
    expect(second.body.current).toEqual(first.body.selection);
    const stored = await t.prisma.comparisonSelection.findFirstOrThrow();
    expect(
      (stored.picks as Record<string, string | null>)[w.itemIds[1] as string],
    ).toBe(w.b2.publicationId);
  });

  it('es privada: otro usuario, incluido el ADMIN, recibe el mismo 404 y nada cambia', async () => {
    const w = await world();
    await owner.req('post', sel(w), { strategy: 'MIN_COST' }).expect(201);
    const ghost = '6b0c2f6a-0000-4000-8000-000000000004';
    const missing = await admin
      .req('get', `/lists/${ghost}/comparisons/${ghost}/selection`)
      .expect(404);
    for (const [method, url, body] of [
      ['get', sel(w), undefined],
      ['post', sel(w), { strategy: 'MIN_COST', replaceExisting: true }],
      [
        'put',
        sel(w, 'items', w.itemIds[0] as string),
        { version: 1, publicationId: null },
      ],
      ['post', sel(w, 'reset'), { version: 1 }],
    ] as const) {
      const res = await admin.req(method, url, body).expect(404);
      expect(res.body).toEqual(missing.body);
    }
    const stored = await t.prisma.comparisonSelection.findFirstOrThrow();
    expect(stored.version).toBe(1);
  });
});
