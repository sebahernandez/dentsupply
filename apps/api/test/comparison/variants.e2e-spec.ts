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
} from '../support/comparison.js';

describe('HU-044/HU-046 Elegir variantes de un ítem', () => {
  let t: TestApp;
  let owner: Actor;
  let admin: Actor;
  let other: Actor;
  const A = supplier('Alfa');
  const B = supplier('Beta');
  const C = supplier('Gamma');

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
    other = await signedInUser(t, { name: 'Dra. Ajena' });
    const clinicId = await createClinic(admin);
    await addMember(t, admin, clinicId, owner, 'MEMBER');
  });

  const choicesUrl = (v: { listId: string }, itemId: string, number = 1) =>
    `/lists/${v.listId}/versions/${number}/items/${itemId}/variant-choices`;
  const runOf = async (v: { listId: string; number: number }) =>
    (await compare(owner, v).expect(201)).body.run;
  const pubs = (item: { offers: { publicationId: string }[] }) =>
    item.offers.map((o) => o.publicationId).sort();

  /** A2 2 g (Alfa 9.000), A2 4 g (Beta 12.000) and A3 (Gamma 1.000). */
  async function threeVariants() {
    const a22 = seedOffer(A, { price: '9000' });
    const a24 = seedOffer(B, { price: '12000' });
    const a3 = seedOffer(C, { price: '1000' });
    const v = await seedVersion(t, owner, [
      { quantity: '1', variants: [[a22], [a24], [a3]] },
    ]);
    return { v, a22, a24, a3, ids: v.variantIds[0] as string[] };
  }

  it('ítem con varias variantes sin elegir: no participa, figura «elegir variante» y ninguna oferta entra al total', async () => {
    const { v } = await threeVariants();
    const run = await runOf(v);
    const item = run.items[0];
    expect(item.offers).toEqual([]);
    expect(item.variantChoice).toMatchObject({ required: true, chosen: [] });
    expect(item.nonParticipating.notChosenVariant).toBe(3);
    for (const key of ['minCost', 'minSuppliers']) {
      const plan = run.strategies[key].plan;
      expect(plan.lines[0]).toMatchObject({
        publicationId: null,
        unassignedReason: 'CHOOSE_VARIANT',
      });
      expect(plan.knownTotal).toBe('0');
      expect(plan.coverage).toEqual({ covered: 0, total: 1 });
    }
    expect(run.warnings).toContainEqual({
      code: 'VARIANT_CHOICE_REQUIRED',
      items: 1,
    });
    expect(run.variantChoicesUsed).toEqual([]);
    // Tampoco se puede asignar a mano en la selección.
    const start = await owner
      .req('post', `/lists/${v.listId}/comparisons/${run.id}/selection`, {
        strategy: 'MIN_COST',
      })
      .expect(201);
    expect(start.body.selection.lines[0].publicationId).toBeNull();
    const offerId = randomUUID();
    await owner
      .req(
        'put',
        `/lists/${v.listId}/comparisons/${run.id}/selection/items/${v.itemIds[0]}`,
        { version: start.body.selection.version, publicationId: offerId },
      )
      .expect(409);
  });

  it('compiten solo las variantes elegidas, aunque una no elegida sea más barata', async () => {
    const { v, a22, a24, ids } = await threeVariants();
    const res = await owner
      .req('put', choicesUrl(v, v.itemIds[0] as string), {
        variantIds: [ids[0], ids[1]],
      })
      .expect(200);
    expect(res.body.choices).toHaveLength(2);
    const run = await runOf(v);
    const item = run.items[0];
    expect(pubs(item)).toEqual([a22.publicationId, a24.publicationId].sort());
    expect(item.nonParticipating.notChosenVariant).toBe(1);
    expect(run.strategies.minCost.plan.lines[0].publicationId).toBe(
      a22.publicationId,
    );
    expect(run.strategies.minCost.plan.knownTotal).toBe('9000');
    expect(run.warnings).not.toContainEqual(
      expect.objectContaining({ code: 'VARIANT_CHOICE_REQUIRED' }),
    );
  });

  it('elegir queda registrado: quién, cuándo, y se audita; la elección se puede cambiar', async () => {
    const { v, ids } = await threeVariants();
    const item = v.itemIds[0] as string;
    const first = await owner
      .req('put', choicesUrl(v, item), { variantIds: [ids[0]] })
      .expect(200);
    expect(first.body.choices[0]).toMatchObject({
      itemId: item,
      variantId: ids[0],
      available: true,
    });
    const row = await t.prisma.comparisonVariantChoice.findFirstOrThrow({
      where: { itemId: item },
    });
    expect(row.ownerId).toBe(owner.userId);
    expect(row.chosenAt).toBeInstanceOf(Date);
    await owner
      .req('put', choicesUrl(v, item), { variantIds: [ids[2]] })
      .expect(200);
    const events = await t.prisma.auditEvent.findMany({
      where: { action: 'comparison.variant_choice.changed' },
      orderBy: { createdAt: 'asc' },
    });
    expect(events).toHaveLength(2);
    expect(events.every((e) => e.actorUserId === owner.userId)).toBe(true);
    expect(events[1]?.metadata).toMatchObject({
      before: [ids[0]],
      after: [ids[2]],
    });
    // Repetir la misma elección no genera otro evento.
    await owner
      .req('put', choicesUrl(v, item), { variantIds: [ids[2]] })
      .expect(200);
    expect(
      await t.prisma.auditEvent.count({
        where: { action: 'comparison.variant_choice.changed' },
      }),
    ).toBe(2);
    const list = await owner
      .req('get', `/lists/${v.listId}/versions/1/variant-choices`)
      .expect(200);
    expect(list.body.items[0]).toMatchObject({
      itemId: item,
      choiceRequired: false,
    });
    expect(
      list.body.items[0].variants.filter((x: { chosen: boolean }) => x.chosen),
    ).toHaveLength(1);
  });

  it('cambiar la elección solo afecta comparaciones posteriores y cada ejecución conserva la que usó', async () => {
    const { v, a22, a3, ids } = await threeVariants();
    const item = v.itemIds[0] as string;
    await owner
      .req('put', choicesUrl(v, item), { variantIds: [ids[0]] })
      .expect(200);
    const first = await runOf(v);
    await owner
      .req('put', choicesUrl(v, item), { variantIds: [ids[2]] })
      .expect(200);
    const second = await runOf(v);
    expect(pubs(first.items[0])).toEqual([a22.publicationId]);
    expect(pubs(second.items[0])).toEqual([a3.publicationId]);
    const stored = (
      await owner.req('get', `/lists/${v.listId}/comparisons/${first.id}`)
    ).body.run;
    expect(pubs(stored.items[0])).toEqual([a22.publicationId]);
    expect(stored.variantChoicesUsed).toEqual([
      expect.objectContaining({
        itemId: item,
        variantId: ids[0],
        variantName: 'Variante 1',
        chosenAt: expect.any(String),
      }),
    ]);
    expect(second.variantChoicesUsed).toEqual([
      expect.objectContaining({ variantId: ids[2] }),
    ]);
  });

  it('la elección se mantiene al actualizar la búsqueda; una variante que deja de aparecer queda sin efecto y se avisa', async () => {
    const { v, a22, ids } = await threeVariants();
    const item = v.itemIds[0] as string;
    await owner
      .req('put', choicesUrl(v, item), { variantIds: [ids[0], ids[1]] })
      .expect(200);

    const rewrite = async (keep: number[], price: string) => {
      const row = await t.prisma.productListVersionItem.findUniqueOrThrow({
        where: { id: item },
      });
      const search = row.search as {
        view: { results: { id: string; offers: { price: string }[] }[] };
      };
      search.view.results = search.view.results.filter((_, i) =>
        keep.includes(i),
      );
      for (const r of search.view.results) {
        for (const o of r.offers) o.price = price;
      }
      await t.prisma.productListVersionItem.update({
        where: { id: item },
        data: { search: search as never },
      });
    };

    // Refresh: A3 sigue, A2 4 g desaparece, A2 2 g sigue con otro precio.
    await rewrite([0, 2], '8500');
    const list = await owner
      .req('get', `/lists/${v.listId}/versions/1/variant-choices`)
      .expect(200);
    expect(
      list.body.items[0].choices.map(
        (c: { variantId: string; available: boolean }) => [
          c.variantId,
          c.available,
        ],
      ),
    ).toEqual(
      expect.arrayContaining([
        [ids[0], true],
        [ids[1], false],
      ]),
    );
    const run = await runOf(v);
    expect(pubs(run.items[0])).toEqual([a22.publicationId]);
    expect(run.items[0].variantChoice.unavailable).toEqual([
      expect.objectContaining({ variantId: ids[1] }),
    ]);
    expect(run.warnings).toContainEqual({
      code: 'VARIANT_CHOICE_UNAVAILABLE',
      choices: 1,
    });
    expect(run.variantChoicesUsed).toHaveLength(1);

    // Elegir una variante que ya no aparece se rechaza.
    await owner
      .req('put', choicesUrl(v, item), { variantIds: [ids[1]] })
      .expect(409);
    await owner
      .req('put', choicesUrl(v, item), { variantIds: [ids[0]] })
      .expect(200);
    await rewrite([1], '8000'); // solo queda A3 (índice 1 tras el filtro previo)
    const after = await runOf(v);
    expect(after.items[0].variantChoice.required).toBe(false); // una sola variante
    expect(after.items[0].variantChoice.unavailable).toHaveLength(1);
  });

  it('no pasa a una versión nueva de la lista', async () => {
    const { v, ids } = await threeVariants();
    await owner
      .req('put', choicesUrl(v, v.itemIds[0] as string), {
        variantIds: [ids[0]],
      })
      .expect(200);
    const v2 = await seedVersion(
      t,
      owner,
      [
        {
          quantity: '1',
          variants: [[seedOffer(A)], [seedOffer(B)]],
        },
      ],
      { listId: v.listId, number: 2 },
    );
    const run = await runOf(v2);
    expect(run.items[0].variantChoice.required).toBe(true);
    const list = await owner
      .req('get', `/lists/${v.listId}/versions/2/variant-choices`)
      .expect(200);
    expect(list.body.items[0].choices).toEqual([]);
  });

  it('una sola variante no requiere elección y participa sin pedirla', async () => {
    const only = seedOffer(A, { price: '5000' });
    const v = await seedVersion(t, owner, [{ quantity: '1', offers: [only] }]);
    const run = await runOf(v);
    expect(run.items[0].variantChoice.required).toBe(false);
    expect(pubs(run.items[0])).toEqual([only.publicationId]);
    expect(run.warnings).toEqual([]);
    const res = await owner
      .req('put', choicesUrl(v, v.itemIds[0] as string), {
        variantIds: [v.variantIds[0]?.[0]],
      })
      .expect(409);
    expect(res.body.code).toBe('VARIANT_CHOICE_NOT_NEEDED');
  });

  it('la variante elegida no reemplaza la aprobación: una POSSIBLE de la variante elegida sigue sin participar hasta aprobarla', async () => {
    const exact = seedOffer(A, { price: '10000' });
    const possible = seedOffer(B, { level: 'POSSIBLE', price: '7000' });
    const v = await seedVersion(t, owner, [
      {
        quantity: '1',
        variants: [[exact, possible], [seedOffer(C, { price: '100' })]],
      },
    ]);
    const item = v.itemIds[0] as string;
    const ids = v.variantIds[0] as string[];
    await owner
      .req('put', choicesUrl(v, item), { variantIds: [ids[0]] })
      .expect(200);
    expect(pubs((await runOf(v)).items[0])).toEqual([exact.publicationId]);
    await owner
      .req(
        'put',
        `/lists/${v.listId}/versions/1/items/${item}/approvals/${possible.publicationId}`,
        {},
      )
      .expect(200);
    expect(pubs((await runOf(v)).items[0])).toEqual(
      [exact.publicationId, possible.publicationId].sort(),
    );
    // Una aprobación sin variante elegida tampoco hace participar al ítem.
    await owner.req('delete', choicesUrl(v, item)).expect(204);
    expect((await runOf(v)).items[0].offers).toEqual([]);
  });

  it('ofertas sin clasificar y alternativas de un ítem con varias variantes solo participan aprobadas y con alguna variante elegida', async () => {
    const unclassified = seedOffer(C, { level: null, price: '500' });
    const alternative = seedOffer(B, { level: 'ALTERNATIVE', price: '400' });
    const v = await seedVersion(t, owner, [
      {
        quantity: '1',
        variants: [[seedOffer(A, { price: '9000' })], [seedOffer(A)]],
        alternatives: [alternative],
      },
    ]);
    // Se inyecta una oferta sin clasificar en el resultado guardado.
    const row = await t.prisma.productListVersionItem.findUniqueOrThrow({
      where: { id: v.itemIds[0] as string },
    });
    const search = row.search as { view: { results: unknown[] } };
    search.view.results.push({
      kind: 'UNCLASSIFIED',
      id: randomUUID(),
      offers: [unclassified],
    });
    await t.prisma.productListVersionItem.update({
      where: { id: row.id },
      data: { search: search as never },
    });
    const item = v.itemIds[0] as string;
    const ids = v.variantIds[0] as string[];
    for (const offer of [unclassified, alternative]) {
      await owner
        .req(
          'put',
          `/lists/${v.listId}/versions/1/items/${item}/approvals/${offer.publicationId}`,
          { confirmNotEquivalent: true },
        )
        .expect(200);
    }
    // Aprobadas, pero sin variante elegida el ítem no participa.
    expect((await runOf(v)).items[0].offers).toEqual([]);
    await owner
      .req('put', choicesUrl(v, item), { variantIds: [ids[0]] })
      .expect(200);
    expect(pubs((await runOf(v)).items[0])).toHaveLength(3);
  });

  it('valida las variantes: ajenas a los resultados, vacías o mal formadas se rechazan', async () => {
    const { v } = await threeVariants();
    const url = choicesUrl(v, v.itemIds[0] as string);
    expect(
      (await owner.req('put', url, { variantIds: [randomUUID()] }).expect(409))
        .body.code,
    ).toBe('VARIANT_NOT_IN_RESULTS');
    await owner.req('put', url, { variantIds: [] }).expect(400);
    await owner.req('put', url, { variantIds: ['x'] }).expect(400);
    expect(await t.prisma.comparisonVariantChoice.count()).toBe(0);
  });

  it('privado: otro usuario o el ADMIN de la clínica reciben 404 y nada cambia', async () => {
    const { v, ids } = await threeVariants();
    const item = v.itemIds[0] as string;
    await owner
      .req('put', choicesUrl(v, item), { variantIds: [ids[0]] })
      .expect(200);
    for (const who of [other, admin]) {
      await who
        .req('get', `/lists/${v.listId}/versions/1/variant-choices`)
        .expect(404);
      await who
        .req('put', choicesUrl(v, item), { variantIds: [ids[1]] })
        .expect(404);
      await who.req('delete', choicesUrl(v, item)).expect(404);
    }
    const rows = await t.prisma.comparisonVariantChoice.findMany();
    expect(rows.map((r) => r.variantId)).toEqual([ids[0]]);
  });
});
