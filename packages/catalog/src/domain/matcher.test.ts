import { describe, expect, it } from 'vitest';
import type { AttributeDef } from './attributes.js';
import {
  MATCHING_RULES_VERSION,
  matchPublication,
  type MatchPublication,
  type MatchVariant,
} from './matcher.js';

const RESIN_ATTRS: AttributeDef[] = [
  {
    key: 'shade',
    label: 'Tono',
    type: 'enum',
    values: [
      { value: 'A1', aliases: [] },
      { value: 'A2', aliases: ['A-2'] },
      { value: 'A3', aliases: [] },
    ],
  },
  { key: 'contentPerUnit', label: 'Contenido', type: 'content', unit: 'G' },
];

const BRAND_A = { id: 'brand-a', slug: 'marca-ejemplo-a' };
const BRAND_B = { id: 'brand-b', slug: 'marca-ejemplo-b' };

function variant(
  key: string,
  options: {
    product?: string;
    line?: string;
    lineAliases?: string[];
    brand?: typeof BRAND_A;
    shade?: string;
    grams?: string;
    gtins?: string[];
    codes?: string[];
  } = {},
): MatchVariant {
  const attributes: MatchVariant['attributes'] = {
    ...(options.shade ? { shade: options.shade } : {}),
    ...(options.grams
      ? { contentPerUnit: { amount: options.grams, unit: 'G' } }
      : {}),
  };
  const brand = options.brand ?? BRAND_A;
  const product = options.product ?? 'flow';
  return {
    id: `id-${key}`,
    key,
    productId: `prod-${product}`,
    productKey: product,
    brandId: brand.id,
    brandSlug: brand.slug,
    productLine: options.line ?? 'Ejemplo Flow',
    lineAliases: options.lineAliases ?? [],
    categoryKey: 'resina-compuesta',
    attributeDefs: RESIN_ATTRS,
    attributes,
    gtins: options.gtins ?? [],
    manufacturerCodes: options.codes ?? [],
  };
}

const GTIN_X = '07800000000016'; // 7800000000016, valid
const FLOW_A2_4 = variant('flow-a2-4g', {
  shade: 'A2',
  grams: '4',
  gtins: [GTIN_X],
  codes: ['REF2004'],
});
const FLOW_A3_4 = variant('flow-a3-4g', { shade: 'A3', grams: '4' });
const FLOW_A2_20 = variant('flow-a2-20g', { shade: 'A2', grams: '20' });
const PLUS_A2_4 = variant('plus-a2-4g', {
  product: 'plus',
  line: 'Ejemplo Flow Plus',
  shade: 'A2',
  grams: '4',
});
const OTHER_A2_4 = variant('otra-a2-4g', {
  product: 'otra',
  line: 'Otra Linea',
  brand: BRAND_B,
  shade: 'A2',
  grams: '4',
});
const ALL = [FLOW_A2_4, FLOW_A3_4, FLOW_A2_20, PLUS_A2_4, OTHER_A2_4];

const pub = (overrides: Partial<MatchPublication> = {}): MatchPublication => ({
  title: 'Resina Ejemplo Flow',
  brandId: BRAND_A.id,
  brandSlug: BRAND_A.slug,
  gtin: null,
  manufacturerCode: null,
  contentPerUnit: null,
  contentUnit: null,
  ...overrides,
});

const linked = (decision: ReturnType<typeof matchPublication>) => {
  if (decision.outcome !== 'LINKED')
    throw new Error(`not linked: ${decision.outcome}`);
  return decision;
};

describe('HU-027 EXACT por identificador fuerte', () => {
  it('GTIN coincidente sin contradicciones es EXACT y la evidencia indica el identificador', () => {
    const d = linked(
      matchPublication(
        pub({
          title: 'Producto sin datos',
          gtin: '7800000000016',
          brandId: null,
          brandSlug: null,
        }),
        ALL,
      ),
    );
    expect(d).toMatchObject({ variantKey: 'flow-a2-4g', level: 'EXACT' });
    expect(d.evidence.rule).toBe('IDENTIFIER_GTIN');
    expect(d.evidence.matchedFields[0]).toEqual({
      field: 'gtin',
      publicationValue: GTIN_X,
      variantValue: GTIN_X,
    });
    expect(d.evidence.rulesVersion).toBe(MATCHING_RULES_VERSION);
  });

  it('el GTIN se reconoce con espacios y guiones', () => {
    const d = linked(
      matchPublication(
        pub({
          title: 'x',
          gtin: '7 800000-000016',
          brandId: null,
          brandSlug: null,
        }),
        ALL,
      ),
    );
    expect(d.variantKey).toBe('flow-a2-4g');
  });

  it('código de fabricante más marca normalizada coincidente es EXACT', () => {
    const d = linked(
      matchPublication(pub({ title: 'x', manufacturerCode: 'ref-2004' }), ALL),
    );
    expect(d).toMatchObject({ variantKey: 'flow-a2-4g', level: 'EXACT' });
    expect(d.evidence.rule).toBe('IDENTIFIER_MANUFACTURER_CODE');
    expect(d.evidence.matchedFields.map((f) => f.field)).toEqual([
      'manufacturerCode',
      'brand',
    ]);
  });

  it('un código de fabricante sin marca normalizada no es un identificador fuerte', () => {
    const d = matchPublication(
      pub({
        title: 'x',
        manufacturerCode: 'REF2004',
        brandId: null,
        brandSlug: null,
      }),
      ALL,
    );
    expect(d.outcome).toBe('UNCLASSIFIED');
  });

  it('un GTIN con dígito verificador inválido no cuenta como identificador', () => {
    const d = matchPublication(
      pub({
        title: 'x',
        gtin: '7800000000017',
        brandId: null,
        brandSlug: null,
      }),
      ALL,
    );
    expect(d.outcome).toBe('UNCLASSIFIED');
  });

  it('un atributo declarado igual no impide el EXACT por identificador', () => {
    const d = linked(
      matchPublication(
        pub({
          title: 'Resina A2',
          gtin: GTIN_X,
          contentPerUnit: '4',
          contentUnit: 'G',
        }),
        ALL,
      ),
    );
    expect(d.level).toBe('EXACT');
    expect(d.evidence.matchedFields.map((f) => f.field)).toContain(
      'attribute:shade',
    );
  });
});

describe('HU-027 EXACT por atributos completos', () => {
  it('marca, línea y todos los atributos declarados y coincidentes es EXACT y lista los atributos comparados', () => {
    const d = linked(
      matchPublication(
        pub({
          title: 'Resina Ejemplo Flow A2 jeringa',
          contentPerUnit: '4',
          contentUnit: 'G',
        }),
        ALL,
      ),
    );
    expect(d).toMatchObject({ variantKey: 'flow-a2-4g', level: 'EXACT' });
    expect(d.evidence.rule).toBe('ATTRIBUTES_COMPLETE');
    expect(d.evidence.unconfirmed).toEqual([]);
    expect(d.evidence.matchedFields).toEqual([
      {
        field: 'brand',
        publicationValue: BRAND_A.slug,
        variantValue: BRAND_A.slug,
      },
      {
        field: 'productLine',
        publicationValue: 'ejemplo flow',
        variantValue: 'Ejemplo Flow',
      },
      {
        field: 'attribute:contentPerUnit',
        publicationValue: '4 G',
        variantValue: '4 G',
      },
      { field: 'attribute:shade', publicationValue: 'A2', variantValue: 'A2' },
    ]);
  });

  it('el mismo producto con otro envase se asocia a la misma variante', () => {
    const base = {
      title: 'Resina Ejemplo Flow A2',
      contentPerUnit: '4',
      contentUnit: 'G' as const,
    };
    expect(linked(matchPublication(pub(base), ALL)).variantKey).toBe(
      'flow-a2-4g',
    );
    expect(
      linked(
        matchPublication(
          pub({ ...base, title: 'Resina Ejemplo Flow A2 caja 10' }),
          ALL,
        ),
      ).variantKey,
    ).toBe('flow-a2-4g');
  });

  it('la línea más larga prevalece sobre la corta que contiene', () => {
    const d = linked(
      matchPublication(
        pub({
          title: 'Resina Ejemplo Flow Plus A2',
          contentPerUnit: '4',
          contentUnit: 'G',
        }),
        ALL,
      ),
    );
    expect(d.variantKey).toBe('plus-a2-4g');
  });
});

describe('HU-027 POSSIBLE por atributos sin confirmar', () => {
  it('misma marca y línea sin contradicción con un atributo sin declarar es POSSIBLE y lo indica', () => {
    const d = linked(
      matchPublication(pub({ title: 'Resina Ejemplo Flow A3' }), ALL),
    );
    expect(d).toMatchObject({ variantKey: 'flow-a3-4g', level: 'POSSIBLE' });
    expect(d.evidence.rule).toBe('ATTRIBUTES_PARTIAL');
    expect(d.evidence.unconfirmed).toEqual(['contentPerUnit']);
  });

  it('un tono ambiguo en el título queda sin confirmar, no se elige', () => {
    const only = [FLOW_A3_4];
    const d = linked(
      matchPublication(
        pub({
          title: 'Resina Ejemplo Flow A2 A3',
          contentPerUnit: '4',
          contentUnit: 'G',
        }),
        only,
      ),
    );
    expect(d.level).toBe('POSSIBLE');
    expect(d.evidence.unconfirmed).toEqual(['shade']);
  });

  it('sin la marca normalizada no hay candidatas', () => {
    const d = matchPublication(pub({ brandId: null, brandSlug: null }), ALL);
    expect(d.outcome).toBe('UNCLASSIFIED');
  });
});

describe('HU-027 Contradicción descarta', () => {
  it.each([
    [
      'otro tono',
      {
        title: 'Resina Ejemplo Flow A1',
        contentPerUnit: '4',
        contentUnit: 'G' as const,
      },
    ],
    [
      'otro contenido por unidad',
      {
        title: 'Resina Ejemplo Flow A2',
        contentPerUnit: '5',
        contentUnit: 'G' as const,
      },
    ],
    [
      'otra unidad de contenido',
      {
        title: 'Resina Ejemplo Flow A2',
        contentPerUnit: '4',
        contentUnit: 'ML' as const,
      },
    ],
  ])('%s: la variante no es EXACT ni POSSIBLE', (_name, overrides) => {
    const d = matchPublication(pub(overrides), [FLOW_A2_4]);
    expect(d.outcome).toBe('UNCLASSIFIED');
    if (d.outcome === 'UNCLASSIFIED') {
      expect(d.detail.candidates[0]?.contradictions).toHaveLength(1);
    }
  });

  it('la variante contradicha se descarta y otra variante sí coincide', () => {
    const d = linked(
      matchPublication(
        pub({
          title: 'Resina Ejemplo Flow A3',
          contentPerUnit: '4',
          contentUnit: 'G',
        }),
        ALL,
      ),
    );
    expect(d.variantKey).toBe('flow-a3-4g');
  });
});

describe('HU-027 Identificador en conflicto', () => {
  it.each([
    [
      'la marca contradice',
      {
        title: 'x',
        gtin: '7800000000016',
        brandId: BRAND_B.id,
        brandSlug: BRAND_B.slug,
      },
    ],
    [
      'un atributo declarado contradice',
      {
        title: 'Resina A3',
        gtin: '7800000000016',
        brandId: null,
        brandSlug: null,
      },
    ],
    [
      'el contenido declarado contradice',
      {
        title: 'x',
        gtin: '7800000000016',
        brandId: null,
        brandSlug: null,
        contentPerUnit: '20',
        contentUnit: 'G' as const,
      },
    ],
  ])('%s: no se relaciona y queda en revisión', (_name, overrides) => {
    const d = matchPublication(pub(overrides), ALL);
    expect(d).toMatchObject({
      outcome: 'REVIEW',
      reason: 'IDENTIFIER_CONFLICT',
    });
    if (d.outcome === 'REVIEW') {
      expect(d.detail.candidates[0]).toMatchObject({
        variantKey: 'flow-a2-4g',
        identifier: 'GTIN',
      });
    }
  });

  it('un conflicto de identificador no se resuelve con las reglas de atributos', () => {
    const d = matchPublication(
      pub({
        title: 'Resina Ejemplo Flow A3',
        gtin: '7800000000016',
        contentPerUnit: '4',
        contentUnit: 'G',
      }),
      ALL,
    );
    expect(d).toMatchObject({
      outcome: 'REVIEW',
      reason: 'IDENTIFIER_CONFLICT',
    });
  });
});

describe('HU-027 Empate entre candidatas', () => {
  it('dos variantes con el mismo resultado POSSIBLE no se relacionan', () => {
    const d = matchPublication(pub({ title: 'Resina Ejemplo Flow A2' }), ALL);
    expect(d).toMatchObject({ outcome: 'REVIEW', reason: 'TIE' });
    if (d.outcome === 'REVIEW') {
      expect(d.detail.candidates.map((c) => c.variantKey)).toEqual([
        'flow-a2-20g',
        'flow-a2-4g',
      ]);
    }
  });

  it('dos variantes EXACT con el mismo resultado no se relacionan', () => {
    const twin = { ...variant('flow-a2-4g-bis', { shade: 'A2', grams: '4' }) };
    const d = matchPublication(
      pub({
        title: 'Resina Ejemplo Flow A2',
        contentPerUnit: '4',
        contentUnit: 'G',
      }),
      [FLOW_A2_4, twin],
    );
    expect(d).toMatchObject({ outcome: 'REVIEW', reason: 'TIE' });
  });

  it('un EXACT único prevalece sobre un POSSIBLE de otra variante', () => {
    const loose = variant('flow-a2-any', { shade: 'A2' });
    const strict = variant('flow-a2-4g', { shade: 'A2', grams: '4' });
    const d = linked(
      matchPublication(pub({ title: 'Resina Ejemplo Flow A2' }), [
        loose,
        strict,
      ]),
    );
    expect(d).toMatchObject({ variantKey: 'flow-a2-any', level: 'EXACT' });
  });

  it('el empate entre identificadores de dos variantes va a revisión', () => {
    const second = variant('flow-a2-4g-copy', {
      shade: 'A2',
      grams: '4',
      codes: ['REF2004'],
    });
    const d = matchPublication(
      pub({ title: 'x', manufacturerCode: 'REF2004' }),
      [FLOW_A2_4, second],
    );
    expect(d).toMatchObject({ outcome: 'REVIEW', reason: 'TIE' });
  });
});

describe('HU-026 Publicación sin canónico', () => {
  it('sin candidata queda sin clasificar', () => {
    const d = matchPublication(
      pub({ title: 'Producto desconocido', brandId: null, brandSlug: null }),
      ALL,
    );
    expect(d.outcome).toBe('UNCLASSIFIED');
  });

  it('sin variantes en el catálogo queda sin clasificar', () => {
    expect(matchPublication(pub(), []).outcome).toBe('UNCLASSIFIED');
  });
});

describe('HU-027 Neutralidad', () => {
  it('el matcher no recibe datos del proveedor: mismos datos, mismo resultado', () => {
    const input = pub({ title: 'Resina Ejemplo Flow A3' });
    // The input type has no supplier field at all; extra fields a caller
    // might smuggle in (kind, payment) cannot change the outcome either.
    const withSupplierNoise = {
      ...input,
      supplierKind: 'ASSOCIATE',
      paid: true,
    } as MatchPublication;
    expect(matchPublication(withSupplierNoise, ALL)).toEqual(
      matchPublication(
        { ...input, supplierKind: 'EXTERNAL', paid: false } as MatchPublication,
        ALL,
      ),
    );
    expect(Object.keys(input).sort()).toEqual(
      [
        'brandId',
        'brandSlug',
        'contentPerUnit',
        'contentUnit',
        'gtin',
        'manufacturerCode',
        'title',
      ].sort(),
    );
  });

  it('el resultado no depende del orden de las variantes', () => {
    const input = pub({ title: 'Resina Ejemplo Flow A3' });
    expect(matchPublication(input, ALL)).toEqual(
      matchPublication(input, [...ALL].reverse()),
    );
  });
});
