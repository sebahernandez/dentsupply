import { describe, expect, it } from 'vitest';
import { evaluateItem } from './evaluate.js';
import { buildPlan } from './plan.js';
import {
  compareStrategies,
  pickMinCost,
  pickMinSuppliers,
} from './strategies.js';
import {
  FRESH,
  NOW,
  cajas,
  evaluated,
  offer,
  raw,
  unidades,
} from './test-helpers.js';

const winner = (item: ReturnType<typeof evaluated>) =>
  pickMinCost([item])[item.itemId];

describe('HU-044 Menor costo', () => {
  it('elige la oferta de menor costo total: 2 cajas a 10.000 vs 9.500', () => {
    const item = evaluated(
      raw('i1', [
        offer({ publicationId: 'p1', supplierName: 'A', price: '10000' }),
        offer({ publicationId: 'p2', supplierName: 'B', price: '9500' }),
      ]),
    );
    expect(winner(item)).toBe('p2');
    const plan = buildPlan([item], pickMinCost([item]));
    expect(plan.lines[0]?.cost).toBe('19000');
    expect(plan.suppliers).toMatchObject([
      { supplierName: 'B', subtotal: '19000' },
    ]);
  });

  it('redondea a envases enteros: 30 u con cajas de 25 a 8.000 = 2 cajas, 16.000, sobrante 20', () => {
    const item = evaluated(
      raw(
        'i1',
        [
          offer({
            publicationId: 'p1',
            price: '8000',
            pack: { packType: 'caja', unitsPerPack: 25, unitType: 'unidad' },
          }),
        ],
        { quantity: '30', unit: 'u', requestedUnit: unidades },
      ),
    );
    const [o] = item.offers;
    expect(o).toMatchObject({
      packs: '2',
      cost: '16000',
      leftover: { amount: '20', unit: 'unidad' },
    });
  });

  it('el sobrante también se paga: la caja de 50 a 14.000 gana a dos de 25 a 8.000', () => {
    const item = evaluated(
      raw(
        'i1',
        [
          offer({
            publicationId: 'p25',
            supplierName: 'A',
            price: '8000',
            pack: { packType: 'caja', unitsPerPack: 25, unitType: 'unidad' },
          }),
          offer({
            publicationId: 'p50',
            supplierName: 'B',
            price: '14000',
            pack: { packType: 'caja', unitsPerPack: 50, unitType: 'unidad' },
          }),
        ],
        { quantity: '30', unit: 'u', requestedUnit: unidades },
      ),
    );
    expect(winner(item)).toBe('p50');
    expect(item.offers.find((o) => o.publicationId === 'p25')?.cost).toBe(
      '16000',
    );
  });

  it('solo ofertas elegibles: una POSSIBLE no aprobada no participa aunque sea más barata', () => {
    const item = evaluated(
      raw('i1', [
        offer({ publicationId: 'exact', price: '10000' }),
        offer({
          publicationId: 'possible',
          supplierName: 'B',
          level: 'POSSIBLE',
          price: '7000',
        }),
      ]),
    );
    expect(winner(item)).toBe('exact');
    expect(item.offers.map((o) => o.publicationId)).toEqual(['exact']);
    expect(item.nonParticipating).toMatchObject({
      count: 1,
      byLevel: { POSSIBLE: 1, ALTERNATIVE: 0, UNCLASSIFIED: 0 },
    });
  });

  it('una oferta aprobada participa solo en su ítem', () => {
    const base = [
      offer({ publicationId: 'exact', price: '10000' }),
      offer({
        publicationId: 'possible',
        supplierName: 'B',
        level: 'POSSIBLE',
        price: '7000',
      }),
    ];
    const approvals = [
      { approvalId: 'ap1', itemId: 'i1', publicationId: 'possible' },
    ];
    const first = evaluateItem(raw('i1', base), approvals, NOW);
    const second = evaluateItem(raw('i2', base), approvals, NOW);
    expect(pickMinCost([first])['i1']).toBe('possible');
    expect(
      first.offers.find((o) => o.publicationId === 'possible'),
    ).toMatchObject({ approved: true, approvalId: 'ap1' });
    expect(pickMinCost([second])['i2']).toBe('exact');
  });

  it('una aprobación cuya oferta ya no está queda sin efecto y se informa', () => {
    const item = evaluateItem(
      raw('i1', [offer({ publicationId: 'exact' })]),
      [{ approvalId: 'ap1', itemId: 'i1', publicationId: 'gone' }],
      NOW,
    );
    expect(item.approvalsUnavailable).toEqual([
      { approvalId: 'ap1', publicationId: 'gone' },
    ]);
    expect(item.offers).toHaveLength(1);
  });

  it('unidad no comparable: sin ganador y con ese motivo si no hay otra elegible', () => {
    const item = evaluated(
      raw('i1', [offer({ publicationId: 'p1', price: '9000' })], {
        quantity: '30',
        unit: 'u',
        requestedUnit: unidades,
      }),
    );
    expect(item.offers[0]).toMatchObject({
      status: 'UNIT_NOT_COMPARABLE',
      cost: null,
    });
    const plan = buildPlan([item], pickMinCost([item]));
    expect(plan.lines[0]?.unassignedReason).toBe('UNIT_NOT_COMPARABLE');
    expect(plan.knownTotal).toBe('0');
  });

  it.each([null, '0', '-5'])(
    'precio por consultar (%s): fuera del subtotal y total incompleto',
    (price) => {
      const item = evaluated(
        raw('i1', [offer({ publicationId: 'p1', price })]),
      );
      const plan = buildPlan([item], pickMinCost([item]));
      expect(plan.lines[0]?.unassignedReason).toBe('PRICE_ON_REQUEST');
      expect(plan.warnings).toContainEqual({
        code: 'INCOMPLETE_TOTAL',
        missingItems: 1,
        unpricedItems: 0,
      });
    },
  );

  it('ítems sin ganador con su motivo: sin resultados, sin búsqueda y solo no aprobadas', () => {
    const none = evaluated(raw('i1', []));
    const notSearched = evaluated(
      raw('i2', [], { searchState: 'NOT_SEARCHED' }),
    );
    const onlyUnapproved = evaluated(
      raw('i3', [offer({ publicationId: 'x', level: 'ALTERNATIVE' })]),
    );
    const plan = buildPlan(
      [none, notSearched, onlyUnapproved],
      pickMinCost([none, notSearched, onlyUnapproved]),
    );
    expect(plan.lines.map((l) => l.unassignedReason)).toEqual([
      'NO_RESULTS',
      'NOT_SEARCHED',
      'ONLY_UNAPPROVED',
    ]);
    expect(plan.coverage).toEqual({ covered: 0, total: 3 });
    expect(plan.warnings).toContainEqual({ code: 'NOT_SEARCHED', items: 1 });
    expect(plan.warnings).toContainEqual({
      code: 'INCOMPLETE_TOTAL',
      missingItems: 3,
      unpricedItems: 0,
    });
  });

  it('otra moneda: se muestra, no compite ni entra al total y gana la de CLP', () => {
    const item = evaluated(
      raw('i1', [
        offer({ publicationId: 'clp', supplierName: 'A', price: '10000' }),
        offer({
          publicationId: 'usd',
          supplierName: 'B',
          price: '5',
          currency: 'USD',
        }),
      ]),
    );
    expect(item.offers.find((o) => o.publicationId === 'usd')).toMatchObject({
      status: 'OTHER_CURRENCY',
      cost: null,
    });
    expect(winner(item)).toBe('clp');
    expect(buildPlan([item], pickMinCost([item])).knownTotal).toBe('20000');
  });

  it('una oferta sin moneda con precio tampoco se compara', () => {
    const item = evaluated(
      raw('i1', [offer({ publicationId: 'p', currency: null })]),
    );
    expect(item.offers[0]?.status).toBe('OTHER_CURRENCY');
  });

  it('mezcla de IVA: cada línea lo indica, no se aplica ninguna tasa y el total advierte', () => {
    const items = [
      evaluated(
        raw('i1', [
          offer({ publicationId: 'a', taxStatus: 'INCLUDED', price: '1000' }),
        ]),
      ),
      evaluated(
        raw('i2', [
          offer({ publicationId: 'b', taxStatus: 'EXCLUDED', price: '1000' }),
        ]),
      ),
      evaluated(
        raw('i3', [
          offer({ publicationId: 'c', taxStatus: 'UNKNOWN', price: '1000' }),
        ]),
      ),
    ];
    const plan = buildPlan(items, pickMinCost(items));
    expect(plan.lines.map((l) => l.taxStatus)).toEqual([
      'INCLUDED',
      'EXCLUDED',
      'UNKNOWN',
    ]);
    expect(plan.knownTotal).toBe('6000');
    expect(plan.warnings).toContainEqual({
      code: 'MIXED_TAX',
      statuses: ['EXCLUDED', 'INCLUDED', 'UNKNOWN'],
    });
  });

  it('precios de más de 72 horas participan marcados y el total advierte', () => {
    const item = evaluated(
      raw('i1', [
        offer({ publicationId: 'old', verifiedAt: '2026-11-25T08:00:00Z' }),
      ]),
    );
    expect(item.offers[0]?.stale).toBe(true);
    expect(buildPlan([item], pickMinCost([item])).warnings).toContainEqual({
      code: 'STALE_PRICES',
      lines: 1,
    });
  });

  it('desempate determinista: más reciente, luego stock confirmado, luego nombre', () => {
    const tie = (
      a: Partial<Parameters<typeof offer>[0]>,
      b: Partial<Parameters<typeof offer>[0]>,
    ) =>
      winner(
        evaluated(
          raw('i1', [
            offer({ publicationId: 'pa', supplierName: 'Beta', ...a }),
            offer({ publicationId: 'pb', supplierName: 'Alfa', ...b }),
          ]),
        ),
      );
    expect(
      tie({ verifiedAt: '2026-11-29T10:00:00Z' }, { verifiedAt: FRESH }),
    ).toBe('pa');
    expect(
      tie({ stock: { state: 'CONFIRMED', availability: 'AVAILABLE' } }, {}),
    ).toBe('pa');
    expect(tie({}, {})).toBe('pb'); // Alfa antes que Beta
    // El mismo resultado en cada ejecución, sin importar el orden de entrada.
    const offers = [
      offer({ publicationId: 'pa', supplierName: 'Beta' }),
      offer({ publicationId: 'pb', supplierName: 'Alfa' }),
    ];
    expect(winner(evaluated(raw('i1', offers)))).toBe(
      winner(evaluated(raw('i1', [...offers].reverse()))),
    );
  });

  it('el despacho nunca se suma y cada proveedor lo deja por confirmar', () => {
    const item = evaluated(
      raw('i1', [offer({ publicationId: 'p', shipping: '5000' })]),
    );
    const plan = buildPlan([item], pickMinCost([item]));
    expect(plan.knownTotal).toBe('20000');
    expect(
      plan.suppliers.every((s) => s.shipping === 'TO_CONFIRM_WITH_SUPPLIER'),
    ).toBe(true);
  });

  it('usa aritmética decimal exacta', () => {
    const item = evaluated(
      raw('i1', [offer({ publicationId: 'p', price: '0.1' })], {
        quantity: '3',
      }),
    );
    expect(buildPlan([item], pickMinCost([item])).knownTotal).toBe('0.3');
  });
});

// Builds `count` items where supplier `s` offers the items in `cover`.
const world = (
  coverage: Record<string, { items: string[]; price?: Record<string, string> }>,
  itemIds: string[],
) =>
  itemIds.map((id) =>
    evaluated(
      raw(
        id,
        Object.entries(coverage).flatMap(([supplier, def]) =>
          def.items.includes(id)
            ? [
                offer({
                  publicationId: `${supplier}-${id}`,
                  supplierId: `id-${supplier}`,
                  supplierName: supplier,
                  price: def.price?.[id] ?? '1000',
                }),
              ]
            : [],
        ),
      ),
    ),
  );

describe('HU-045 Menos proveedores', () => {
  const ids = ['i1', 'i2', 'i3', 'i4', 'i5'];

  it('prioriza cobertura y luego cantidad de proveedores aunque el total sea mayor', () => {
    const items = world(
      {
        A: {
          items: ids,
          price: Object.fromEntries(ids.map((i) => [i, '5000'])),
        },
        B: { items: ['i1', 'i2', 'i3'] },
        C: { items: ['i4', 'i5'] },
      },
      ids,
    );
    const { minCost, minSuppliers } = compareStrategies(items);
    expect(minSuppliers.plan.supplierCount).toBe(1);
    expect(minSuppliers.plan.coverage).toEqual({ covered: 5, total: 5 });
    expect(minSuppliers.plan.suppliers[0]?.supplierName).toBe('A');
    // Transparencia frente a menor costo: B y C salen más baratos.
    expect(minCost.plan.knownTotal).toBe('10000');
    expect(minCost.plan.supplierCount).toBe(2);
    expect(minSuppliers.versusMinCost).toEqual({
      costDifference: '40000',
      suppliersFewer: 1,
      differentCostedItems: false,
    });
    expect(minSuppliers.approximate).toBe(false);
  });

  it('la cobertura gana sobre la cantidad de proveedores', () => {
    const items = world(
      {
        A: { items: ['i1', 'i2', 'i3', 'i4'] },
        B: { items: ['i1', 'i2', 'i3'] },
        C: { items: ['i4', 'i5'] },
      },
      ids,
    );
    const { minSuppliers } = compareStrategies(items);
    // A alone covers 4: covering 5 of 5 wins even though it needs 2 suppliers.
    expect(minSuppliers.plan.coverage.covered).toBe(5);
    expect(minSuppliers.plan.supplierCount).toBe(2);
  });

  it('el costo desempata entre combinaciones equivalentes', () => {
    const cheap = Object.fromEntries(['i1', 'i2'].map((i) => [i, '23000']));
    const dear = Object.fromEntries(['i1', 'i2'].map((i) => [i, '25000']));
    const items = world(
      {
        A: { items: ['i1'], price: { i1: '25000' } },
        B: { items: ['i2'], price: { i2: '25000' } },
        C: { items: ['i1'], price: { i1: '23000' } },
        D: { items: ['i2'], price: { i2: '23000' } },
      },
      ['i1', 'i2'],
    );
    void cheap;
    void dear;
    const { minSuppliers } = compareStrategies(items);
    expect(minSuppliers.plan.knownTotal).toBe('92000'); // 2 cajas cada una: (23.000+23.000)*2
    expect(
      minSuppliers.plan.suppliers.map((s) => s.supplierName).sort(),
    ).toEqual(['C', 'D']);
  });

  it('si los totales empatan gana la combinación de nombres primeros en orden alfabético', () => {
    const items = world({ Zeta: { items: ['i1'] }, Alfa: { items: ['i1'] } }, [
      'i1',
    ]);
    const { minSuppliers } = compareStrategies(items);
    expect(minSuppliers.plan.suppliers.map((s) => s.supplierName)).toEqual([
      'Alfa',
    ]);
  });

  it('precio por consultar también cubre: el ítem queda fuera del total conocido', () => {
    const items = [
      evaluated(
        raw('i1', [
          offer({
            publicationId: 'a1',
            supplierId: 'id-A',
            supplierName: 'A',
            price: '1000',
          }),
        ]),
      ),
      evaluated(
        raw('i2', [
          offer({
            publicationId: 'a2',
            supplierId: 'id-A',
            supplierName: 'A',
            price: null,
          }),
        ]),
      ),
    ];
    const { minSuppliers } = compareStrategies(items);
    expect(minSuppliers.plan.coverage).toEqual({ covered: 2, total: 2 });
    expect(minSuppliers.plan.knownTotal).toBe('2000');
    expect(minSuppliers.plan.warnings).toContainEqual({
      code: 'INCOMPLETE_TOTAL',
      missingItems: 0,
      unpricedItems: 1,
    });
  });

  it('dentro de los proveedores elegidos cada ítem toma la oferta más barata', () => {
    const items = world(
      {
        A: { items: ['i1', 'i2'], price: { i1: '4500', i2: '1000' } },
        B: { items: ['i1', 'i3'], price: { i1: '4250', i3: '1000' } },
      },
      ['i1', 'i2', 'i3'],
    );
    const { minSuppliers } = compareStrategies(items);
    expect(minSuppliers.picks['i1']).toBe('B-i1');
  });

  it('agrupa por proveedor registrado, no por el nombre mostrado', () => {
    const items = [
      evaluated(
        raw('i1', [
          offer({
            publicationId: 'x1',
            supplierId: 'same',
            supplierName: 'Tienda',
            sourceName: 'Shopify',
          }),
        ]),
      ),
      evaluated(
        raw('i2', [
          offer({
            publicationId: 'x2',
            supplierId: 'same',
            supplierName: 'Tienda',
            sourceName: 'Sitio público',
          }),
        ]),
      ),
      evaluated(
        raw('i3', [
          offer({
            publicationId: 'y3',
            supplierId: 'other',
            supplierName: 'Tienda',
          }),
        ]),
      ),
    ];
    const { minSuppliers } = compareStrategies(items);
    expect(minSuppliers.plan.supplierCount).toBe(2);
  });

  it('con más de 20 candidatos el resultado es aproximado; con 20 o menos es exacto', () => {
    const build = (n: number) =>
      world(
        Object.fromEntries(
          Array.from({ length: n }, (_, i) => [
            `S${String(i).padStart(2, '0')}`,
            { items: [`i${i + 1}`] },
          ]),
        ),
        Array.from({ length: n }, (_, i) => `i${i + 1}`),
      );
    expect(pickMinSuppliers(build(20)).approximate).toBe(false);
    const over = pickMinSuppliers(build(21));
    expect(over.approximate).toBe(true);
    expect(over.candidateSuppliers).toBe(21);
    expect(compareStrategies(build(21)).minSuppliers.approximate).toBe(true);
    expect(compareStrategies(build(20)).minSuppliers.approximate).toBe(false);
  });

  it('el método exacto encuentra el óptimo que el codicioso no ve', () => {
    // Greedy takes X first (covers 3) and then needs 2 more; the optimum is {A, B}.
    const items = world(
      {
        X: { items: ['i1', 'i2', 'i5'] },
        A: { items: ['i1', 'i2', 'i3'] },
        B: { items: ['i4', 'i5', 'i6'] },
        Y: { items: ['i3', 'i4'] },
      },
      ['i1', 'i2', 'i3', 'i4', 'i5', 'i6'],
    );
    const { minSuppliers } = compareStrategies(items);
    expect(minSuppliers.plan.coverage.covered).toBe(6);
    expect(minSuppliers.plan.supplierCount).toBe(2);
  });

  it('mismas reglas: otra moneda y no aprobadas no cubren', () => {
    const items = [
      evaluated(
        raw('i1', [
          offer({
            publicationId: 'u',
            supplierId: 'A',
            supplierName: 'A',
            currency: 'USD',
          }),
        ]),
      ),
      evaluated(
        raw('i2', [
          offer({
            publicationId: 'p',
            supplierId: 'A',
            supplierName: 'A',
            level: 'POSSIBLE',
          }),
        ]),
      ),
    ];
    const { minSuppliers } = compareStrategies(items);
    expect(minSuppliers.plan.coverage.covered).toBe(0);
  });

  it('ítems sin búsqueda no cubren y no se asignan', () => {
    const items = [
      evaluated(
        raw('i1', [offer({ publicationId: 'p' })], {
          searchState: 'NOT_SEARCHED',
        }),
      ),
    ];
    const { minSuppliers } = compareStrategies(items);
    expect(minSuppliers.picks['i1']).toBeNull();
  });
});

void cajas;

describe('HU-044/HU-046 variantes elegidas', () => {
  const variants = [
    { variantId: 'a2-2g', name: 'A2 2 g' },
    { variantId: 'a2-4g', name: 'A2 4 g' },
    { variantId: 'a3', name: 'A3 4 g' },
  ];
  const withVariants = (
    offers: ReturnType<typeof offer>[],
    extra: Parameters<typeof raw>[2] = {},
  ) => raw('i1', offers, { variants, ...extra });
  const offers = () => [
    offer({
      publicationId: 'p2g',
      supplierName: 'A',
      variantId: 'a2-2g',
      price: '9000',
    }),
    offer({
      publicationId: 'p4g',
      supplierName: 'B',
      variantId: 'a2-4g',
      price: '12000',
    }),
    offer({
      publicationId: 'p3',
      supplierName: 'C',
      variantId: 'a3',
      price: '1000',
    }),
  ];
  const choice = (variantId: string, choiceId = `c-${variantId}`) => ({
    choiceId,
    itemId: 'i1',
    variantId,
  });

  it('varias variantes sin elegir: el ítem no participa y figura «elegir variante»', () => {
    const item = evaluateItem(withVariants(offers()), [], NOW, []);
    expect(item.variantChoice).toEqual({
      required: true,
      chosen: [],
      unavailable: [],
    });
    expect(item.offers).toEqual([]);
    expect(item.nonParticipating.notChosenVariant).toBe(3);
    const plan = buildPlan([item], pickMinCost([item]));
    expect(plan.lines[0]?.unassignedReason).toBe('CHOOSE_VARIANT');
    expect(plan.knownTotal).toBe('0');
    expect(plan.coverage).toEqual({ covered: 0, total: 1 });
  });

  it('compiten solo las variantes elegidas, aunque otra sea más barata', () => {
    const item = evaluateItem(withVariants(offers()), [], NOW, [
      choice('a2-2g'),
      choice('a2-4g'),
    ]);
    expect(item.offers.map((o) => o.publicationId).sort()).toEqual([
      'p2g',
      'p4g',
    ]);
    expect(item.nonParticipating.notChosenVariant).toBe(1);
    expect(
      item.variants.filter((v) => v.chosen).map((v) => v.variantId),
    ).toEqual(['a2-2g', 'a2-4g']);
    expect(pickMinCost([item])['i1']).toBe('p2g');
  });

  it('una variante elegida que ya no aparece queda sin efecto y se avisa', () => {
    const item = evaluateItem(withVariants(offers()), [], NOW, [
      choice('gone'),
    ]);
    expect(item.variantChoice.required).toBe(true);
    expect(item.variantChoice.unavailable).toEqual([
      { choiceId: 'c-gone', variantId: 'gone' },
    ]);
    const mixed = evaluateItem(withVariants(offers()), [], NOW, [
      choice('gone'),
      choice('a3'),
    ]);
    expect(mixed.offers.map((o) => o.publicationId)).toEqual(['p3']);
    expect(mixed.variantChoice.unavailable).toHaveLength(1);
  });

  it('una sola variante no pide elección y ignora una elección anterior', () => {
    const one = raw(
      'i1',
      [offer({ publicationId: 'p1', variantId: 'a2-2g' })],
      { variants: [variants[0]!] },
    );
    const item = evaluateItem(one, [], NOW, []);
    expect(item.variantChoice.required).toBe(false);
    expect(item.offers).toHaveLength(1);
    const stale = evaluateItem(one, [], NOW, [choice('a3')]);
    expect(stale.offers).toHaveLength(1);
    expect(stale.variantChoice.unavailable).toHaveLength(1);
  });

  it('la elección no reemplaza la aprobación: una POSSIBLE elegida sigue sin participar', () => {
    const list = [
      offer({
        publicationId: 'exact',
        variantId: 'a2-2g',
        supplierName: 'A',
        price: '10000',
      }),
      offer({
        publicationId: 'possible',
        variantId: 'a2-2g',
        supplierName: 'B',
        level: 'POSSIBLE',
        price: '7000',
      }),
    ];
    const item = evaluateItem(withVariants(list), [], NOW, [choice('a2-2g')]);
    expect(item.offers.map((o) => o.publicationId)).toEqual(['exact']);
    expect(item.nonParticipating.count).toBe(1);
    const approved = evaluateItem(
      withVariants(list),
      [{ approvalId: 'ap', itemId: 'i1', publicationId: 'possible' }],
      NOW,
      [choice('a2-2g')],
    );
    expect(pickMinCost([approved])['i1']).toBe('possible');
    // An approval alone does not skip the variant choice.
    const unchosen = evaluateItem(
      withVariants(list),
      [{ approvalId: 'ap', itemId: 'i1', publicationId: 'possible' }],
      NOW,
      [],
    );
    expect(unchosen.offers).toEqual([]);
  });

  it('las ofertas sin variante (sin clasificar, alternativas) solo siguen la aprobación una vez elegida alguna variante', () => {
    const list = [
      ...offers(),
      offer({ publicationId: 'unclassified', level: null, supplierName: 'D' }),
    ];
    const chosen = evaluateItem(withVariants(list), [], NOW, [choice('a3')]);
    expect(chosen.offers.map((o) => o.publicationId)).toEqual(['p3']);
    expect(chosen.nonParticipating.byLevel.UNCLASSIFIED).toBe(1);
    const approved = evaluateItem(
      withVariants(list),
      [{ approvalId: 'ap', itemId: 'i1', publicationId: 'unclassified' }],
      NOW,
      [choice('a3')],
    );
    expect(approved.offers.map((o) => o.publicationId).sort()).toEqual([
      'p3',
      'unclassified',
    ]);
  });
});
