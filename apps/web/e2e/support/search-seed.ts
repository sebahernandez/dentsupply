import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

// Fictitious data for the search tests (HU-001..HU-006). It is added to the
// repository's example catalog and loaded through the same admin CLI that
// operators use; contact channels and the failed sync have no CLI, so they use
// SQL. Every name, number and address below is invented.

type Json = Record<string, unknown>;

export const SUPPLIERS = {
  main: 'Dental Búsqueda SpA',
  late: 'Distribuidora Retrasada',
  other: 'Insumos Genéricos Ltda',
} as const;

export const SOURCES = {
  main: 'Catálogo Búsqueda',
  late: 'Catálogo Retrasado',
  other: 'Archivo Genérico',
} as const;

/** What the tests look for (queries and visible titles). */
export const SEARCH = {
  /** EXACT variant (Ionoseal B2), its offers, the stale one and code search. */
  ionoseal: 'Ionoseal',
  ionosealCode: 'ION-B2-15',
  ionosealGtin: '7800000000047',
  /** Variant with one EXACT and one POSSIBLE offer (shade not declared). */
  ionoplus: 'Ionoplus',
  /** ALTERNATIVE of the two above (same functional category, other line). */
  vitrofill: 'Vitrofill',
  /** 25 unclassified results over two brands: pagination and facets. */
  paged: 'Pagitest',
  pagedTotal: 25,
  pagedBrandA: 15,
  pagedBrandB: 10,
  /** Nothing matches this. */
  nothing: 'zzqxwvk',
  unclassifiedTitle: 'Cemento generico ion b2 15 compatible caja x 10 unidades',
  possibleTitle: 'Ionoplus Cemento 15 g caja x 10 unidades',
  exactTitle: 'Ionoseal Cemento B2 15 g caja x 10 unidades',
  unknownTitle: 'Ionoseal Cemento B2 15 g caja x 5 unidades Sin precio',
  lateTitle: 'Ionoseal Cemento B2 15 g caja x 20 unidades Retrasado',
  alternativeTitle: 'Vitrofill Cemento B2 15 g caja x 10 unidades',
  whatsapp: '56911112222',
  email: 'ventas@busqueda.example.test',
  phone: '+56223456789',
  shipping: 'Despacho en 48 horas',
} as const;

const readJson = (path: string): Json =>
  JSON.parse(readFileSync(path, 'utf8')) as Json;

export function searchBrands(repoRoot: string): Json {
  const base = readJson(join(repoRoot, 'data/catalog/brands.json'));
  return {
    ...base,
    brands: [
      ...(base.brands as Json[]),
      { slug: 'marca-busqueda', name: 'Marca Búsqueda', aliases: [] },
      {
        slug: 'laboratorio-busqueda',
        name: 'Laboratorio Búsqueda',
        aliases: [],
      },
    ],
  };
}

export function searchCanonical(repoRoot: string): Json {
  const base = readJson(join(repoRoot, 'data/catalog/canonical.json'));
  const shade = {
    key: 'shade',
    label: 'Tono',
    type: 'enum',
    values: [{ value: 'B1' }, { value: 'B2' }],
  };
  const content = {
    key: 'contentPerUnit',
    label: 'Contenido por unidad',
    type: 'content',
    unit: 'G',
  };
  const grams = { amount: '15', unit: 'G' };
  return {
    ...base,
    categories: [
      ...(base.categories as Json[]),
      {
        key: 'cemento-ionomero',
        name: 'Cemento de ionómero',
        attributes: [shade, content],
      },
    ],
    products: [
      ...(base.products as Json[]),
      {
        key: 'ionoseal',
        name: 'Ionoseal Cemento',
        brand: 'marca-busqueda',
        line: 'Ionoseal',
        category: 'cemento-ionomero',
        variants: [
          {
            key: 'ionoseal-b2-15g',
            attributes: { shade: 'B2', contentPerUnit: grams },
            identifiers: {
              gtin: [SEARCH.ionosealGtin],
              manufacturerCodes: [SEARCH.ionosealCode],
            },
          },
        ],
      },
      {
        key: 'ionoplus',
        name: 'Ionoplus Cemento',
        brand: 'marca-busqueda',
        line: 'Ionoplus',
        category: 'cemento-ionomero',
        variants: [
          {
            key: 'ionoplus-b1-15g',
            attributes: { shade: 'B1', contentPerUnit: grams },
          },
        ],
      },
      {
        key: 'vitrofill',
        name: 'Vitrofill Cemento',
        brand: 'laboratorio-busqueda',
        line: 'Vitrofill',
        category: 'cemento-ionomero',
        variants: [
          {
            key: 'vitrofill-b2-15g',
            attributes: { shade: 'B2', contentPerUnit: grams },
          },
        ],
      },
    ],
  };
}

const item = (id: string, title: string, extra: Json = {}): Json => ({
  id,
  sku: `BSQ-${id}`,
  url: `https://tienda.example.test/busqueda/${id}`,
  title,
  price: '15990',
  currency: 'CLP',
  priceIncludesTax: true,
  stock: 8,
  ...extra,
});

const MARCA = 'Marca Búsqueda';
const LAB = 'Laboratorio Búsqueda';

function mainItems(): Json[] {
  return [
    // EXACT through a strong identifier (manufacturer code + normalized brand).
    item('ion-b2', SEARCH.exactTitle, {
      brand: MARCA,
      manufacturerCode: SEARCH.ionosealCode,
      shipping: SEARCH.shipping,
    }),
    // EXACT, no price, no stock, no shipping: nothing is estimated.
    item('ion-b2-unknown', SEARCH.unknownTitle, {
      brand: MARCA,
      price: undefined,
      priceIncludesTax: undefined,
      stock: undefined,
    }),
    // POSSIBLE: brand and line match, the shade is not declared.
    item('plus-possible', SEARCH.possibleTitle, { brand: MARCA }),
    item('plus-exact', 'Ionoplus Cemento B1 15 g caja x 10 unidades', {
      brand: MARCA,
      price: '14500',
    }),
    // ALTERNATIVE of Ionoseal / Ionoplus: same category, another line.
    item('vitro', SEARCH.alternativeTitle, { brand: LAB, price: '13900' }),
  ];
}

function otherItems(): Json[] {
  const paged = Array.from({ length: SEARCH.pagedTotal }, (_, index) => {
    const number = String(index + 1).padStart(2, '0');
    const brand = index < SEARCH.pagedBrandA ? MARCA : LAB;
    return item(
      `paged-${number}`,
      `Cemento ${SEARCH.paged} Relleno ${number} caja x 10 unidades`,
      { brand },
    );
  });
  return [
    // No known brand and no canonical product: "sin clasificar".
    item('generic', SEARCH.unclassifiedTitle, {
      brand: 'Genérico Desconocido',
      sku: 'GEN-B2-15',
    }),
    ...paged,
  ];
}

function lateItems(): Json[] {
  return [item('ion-b2-late', SEARCH.lateTitle, { brand: MARCA })];
}

interface Registered {
  supplierId: string;
  sourceId: string;
}

type Cli = (args: string[]) => string;

/** Seeds suppliers, sources, publications, contact channels and a failed sync. */
export async function seedSearchData(
  dir: string,
  cli: Cli,
  databaseUrl: string,
): Promise<void> {
  const register = (supplier: string, source: string): Registered =>
    JSON.parse(
      cli([
        'register-source',
        '--supplier-name',
        supplier,
        '--supplier-kind',
        'EXTERNAL',
        '--source-name',
        source,
      ]),
    ) as Registered;
  const sync = (sourceId: string, name: string, items: Json[]) => {
    const file = join(dir, `${name}.json`);
    writeFileSync(file, JSON.stringify({ complete: true, items }));
    cli(['run-sync', '--source', sourceId, '--file', file]);
  };

  const main = register(SUPPLIERS.main, SOURCES.main);
  const late = register(SUPPLIERS.late, SOURCES.late);
  const other = register(SUPPLIERS.other, SOURCES.other);
  sync(main.sourceId, 'search-main', mainItems());
  sync(late.sourceId, 'search-late', lateItems());
  sync(other.sourceId, 'search-other', otherItems());
  for (const registered of [main, late, other]) {
    cli(['match', '--source', registered.sourceId]);
  }

  // The latest sync of the late source fails (its feed file does not exist):
  // its offers are shown as outdated and the coverage as partial (HU-006).
  try {
    cli([
      'run-sync',
      '--source',
      late.sourceId,
      '--file',
      join(dir, 'does-not-exist.json'),
    ]);
  } catch {
    // The CLI exits with 2 for a FAILED run: that is what this step wants.
  }

  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    const channels: [string, string][] = [
      ['WHATSAPP', SEARCH.whatsapp],
      ['EMAIL', SEARCH.email],
      ['PHONE', SEARCH.phone],
      // Rows written by any other path must still never reach the page.
      ['PRODUCT_PAGE', 'javascript:alert(1)'],
      ['WHATSAPP', 'http://insecure.example.test/chat'],
    ];
    for (const [kind, value] of channels) {
      await client.query(
        `INSERT INTO supplier_contact_channels (id, "supplierId", kind, value)
         VALUES (gen_random_uuid(), $1, $2::"ContactChannelKind", $3)`,
        [main.supplierId, kind, value],
      );
    }
  } finally {
    await client.end();
  }
}
