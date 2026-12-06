import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { mapFileItem } from '../infrastructure/file-feed.js';
import { BrandDictionary } from './brand-dictionary.js';
import {
  categoryAttributeDefs,
  normalizeAttributes,
  parseCanonicalFile,
} from './canonical-schema.js';
import { convertCsv, parseHeaderMap } from './csv-converter.js';
import { normalizeGtin, normalizeManufacturerCode } from './identifiers.js';
import { matchPublication, type MatchVariant } from './matcher.js';
import { normalizePublication } from './normalizer.js';

const dir = new URL(
  '../../../../data/catalog/examples/pilot-sim/',
  import.meta.url,
);
const read = (name: string) => readFile(fileURLToPath(new URL(name, dir)));
const readText = async (name: string) => (await read(name)).toString('utf8');

async function loadVariants(): Promise<MatchVariant[]> {
  const canonical = parseCanonicalFile(await readText('canonical.json'));
  const categories = new Map(canonical.categories.map((c) => [c.key, c]));
  return canonical.products.flatMap((product) =>
    product.variants.map((variant) => {
      const category = categories.get(product.category);
      if (!category) throw new Error(`unknown category ${product.category}`);
      return {
        id: variant.key,
        key: variant.key,
        productId: product.key,
        productKey: product.key,
        brandId: product.brand,
        brandSlug: product.brand,
        productLine: product.line,
        lineAliases: product.lineAliases,
        categoryKey: product.category,
        attributeDefs: categoryAttributeDefs(category),
        attributes: normalizeAttributes(variant.attributes),
        gtins: variant.identifiers.gtin.flatMap((g) => normalizeGtin(g) ?? []),
        manufacturerCodes: variant.identifiers.manufacturerCodes.flatMap(
          (c) => normalizeManufacturerCode(c) ?? [],
        ),
      };
    }),
  );
}

async function loadBrands(): Promise<BrandDictionary> {
  const file = JSON.parse(await readText('brands.json')) as {
    brands: { slug: string; name: string; aliases: string[] }[];
  };
  return new BrandDictionary(file.brands.map((b) => ({ id: b.slug, ...b })));
}

const FILES: [string, string?][] = [
  ['proveedor-sim-norte.csv'],
  ['proveedor-sim-sur.csv', 'proveedor-sim-sur.map.json'],
  ['proveedor-sim-centro.csv'],
];

describe('pilot-sim canonical catalog (approved 06-12-2026)', () => {
  it('matches the sample publications as documented in the README', async () => {
    const [variants, brands] = await Promise.all([
      loadVariants(),
      loadBrands(),
    ]);
    const outcomes = new Map<string, string>();
    for (const [file, mapFile] of FILES) {
      const map = mapFile
        ? parseHeaderMap(JSON.parse(await readText(mapFile)) as unknown)
        : undefined;
      const { output } = convertCsv(
        new Uint8Array(await read(file)),
        map ? { map } : {},
      );
      for (const raw of output.items) {
        const item = mapFileItem(raw);
        // Rows without an id are stored INVALID and never matched.
        if (!item.externalId) continue;
        const normalization = normalizePublication(
          { title: item.title, brandRaw: item.brand },
          brands,
        );
        const decision = matchPublication(
          {
            title: item.title,
            brandId: normalization.brandId,
            brandSlug: normalization.brandId,
            gtin: item.gtin ?? null,
            manufacturerCode: item.manufacturerCode ?? null,
            contentPerUnit: normalization.contentPerUnit,
            contentUnit: normalization.contentUnit,
          },
          variants,
        );
        outcomes.set(
          item.externalId,
          decision.outcome === 'LINKED'
            ? `${decision.level}:${decision.evidence.rule}:${decision.variantKey}`
            : decision.outcome === 'REVIEW'
              ? `REVIEW:${decision.reason}`
              : 'UNCLASSIFIED',
        );
      }
    }

    const tally = (prefix: string) =>
      [...outcomes.values()].filter((o) => o.startsWith(prefix)).length;
    expect(outcomes.size).toBe(53);
    expect(tally('EXACT:IDENTIFIER_GTIN')).toBe(45);
    expect(tally('EXACT:ATTRIBUTES_COMPLETE')).toBe(3);
    expect(tally('REVIEW:TIE')).toBe(4);
    expect(tally('UNCLASSIFIED')).toBe(1);

    // Jeringa and compule are separate variants.
    expect(outcomes.get('SN-0002')).toBe(
      'EXACT:IDENTIFIER_GTIN:simdent-flow-a2-jeringa-4g',
    );
    expect(outcomes.get('SN-0019')).toBe(
      'EXACT:IDENTIFIER_GTIN:simdent-flow-a2-compule',
    );
    // Pack size is not a variant: box of 50 and box of 100 share one.
    expect(outcomes.get('SS-0012')).toBe(
      'EXACT:IDENTIFIER_GTIN:anesim-lidosim-2-1-8ml',
    );
    // A GTIN links even without a declared brand.
    expect(outcomes.get('SC-0002')).toBe(
      'EXACT:IDENTIFIER_GTIN:simdent-nano-a2-jeringa-4g',
    );
    // Undeclared shade or size is never guessed.
    for (const id of ['SS-0007', 'SC-0013', 'SS-0016', 'SC-0012']) {
      expect(outcomes.get(id)).toBe('REVIEW:TIE');
    }
    expect(outcomes.get('SC-0009')).toBe('UNCLASSIFIED');
  });
});
