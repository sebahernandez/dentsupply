import { z } from 'zod';
import type { AttributeDef, VariantAttributeValue } from './attributes.js';
import { canonicalJson } from './canonical-json.js';
import { D } from './decimal.js';
import { foldKey } from './fold.js';
import {
  isValidGtin,
  normalizeGtin,
  normalizeManufacturerCode,
} from './identifiers.js';
import { tokenize } from './text-match.js';

/**
 * Format of `data/catalog/canonical.json` (HU-026). The file is curated by
 * DentSupply staff: categories with their clinical attribute schema, products
 * (brand + product line + category) and variants (clinical identity).
 */

const kebab = z
  .string()
  .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'must be lowercase kebab-case')
  .max(80);
const text = (max: number) => z.string().trim().min(1).max(max);

const enumAttribute = z.object({
  key: z
    .string()
    .regex(/^[a-z][a-zA-Z0-9]*$/, 'must be a camelCase identifier')
    .max(40),
  label: text(80),
  type: z.literal('enum'),
  values: z
    .array(
      z.object({
        value: text(60),
        aliases: z.array(text(60)).default([]),
      }),
    )
    .min(1),
});

const contentAttribute = z.object({
  key: z.literal('contentPerUnit'),
  label: text(80),
  type: z.literal('content'),
  unit: z.enum(['G', 'ML', 'MM', 'UNIT']),
});

const categorySchema = z.object({
  key: kebab,
  name: text(120),
  attributes: z.array(z.union([enumAttribute, contentAttribute])).min(1),
});

const attributeValueSchema = z.union([
  text(60),
  z.object({
    amount: z
      .string()
      .regex(/^\d+(\.\d+)?$/, 'amount must be a plain decimal such as "1.8"'),
    unit: z.enum(['G', 'ML', 'MM', 'UNIT']),
  }),
]);

const variantSchema = z.object({
  key: kebab,
  attributes: z.record(z.string(), attributeValueSchema),
  identifiers: z
    .object({
      gtin: z.array(z.string().trim().min(1)).default([]),
      manufacturerCodes: z.array(z.string().trim().min(1)).default([]),
    })
    .default({ gtin: [], manufacturerCodes: [] }),
});

const productSchema = z.object({
  key: kebab,
  name: text(160),
  brand: kebab,
  line: text(120),
  lineAliases: z.array(text(120)).default([]),
  category: kebab,
  variants: z.array(variantSchema).min(1),
});

export const canonicalFileSchema = z
  .object({
    version: z.literal(1),
    categories: z.array(categorySchema),
    products: z.array(productSchema),
  })
  .superRefine((file, ctx) => {
    const issue = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: 'custom', path, message });
    const categories = new Map<string, z.infer<typeof categorySchema>>();
    file.categories.forEach((category, ci) => {
      if (categories.has(category.key)) {
        issue(
          ['categories', ci, 'key'],
          `duplicate category "${category.key}"`,
        );
      }
      categories.set(category.key, category);
      const seen = new Set<string>();
      category.attributes.forEach((attribute, ai) => {
        if (seen.has(attribute.key)) {
          issue(
            ['categories', ci, 'attributes', ai, 'key'],
            `duplicate attribute "${attribute.key}"`,
          );
        }
        seen.add(attribute.key);
        if (attribute.type !== 'enum') return;
        const owners = new Map<string, string>();
        for (const allowed of attribute.values) {
          for (const label of [allowed.value, ...allowed.aliases]) {
            const key = tokenize(label).join(' ');
            if (key === '') {
              issue(
                ['categories', ci, 'attributes', ai],
                `"${label}" has no usable characters`,
              );
              continue;
            }
            const owner = owners.get(key);
            if (owner !== undefined && owner !== allowed.value) {
              issue(
                ['categories', ci, 'attributes', ai],
                `"${label}" is ambiguous: it belongs to "${owner}" and "${allowed.value}"`,
              );
            }
            owners.set(key, allowed.value);
          }
        }
      });
    });

    const productKeys = new Set<string>();
    const variantKeys = new Set<string>();
    const gtins = new Map<string, string>();
    const codes = new Map<string, string>();
    const lines = new Map<string, string>();
    file.products.forEach((product, pi) => {
      if (productKeys.has(product.key)) {
        issue(['products', pi, 'key'], `duplicate product "${product.key}"`);
      }
      productKeys.add(product.key);
      const category = categories.get(product.category);
      if (!category) {
        issue(
          ['products', pi, 'category'],
          `unknown category "${product.category}"`,
        );
      }
      for (const label of [product.line, ...product.lineAliases]) {
        const key = `${product.brand}|${foldKey(label)}`;
        const owner = lines.get(key);
        if (owner !== undefined && owner !== product.key) {
          issue(
            ['products', pi, 'line'],
            `product line "${label}" of brand "${product.brand}" is already used by "${owner}"`,
          );
        }
        lines.set(key, product.key);
      }

      const identities = new Map<string, string>();
      product.variants.forEach((variant, vi) => {
        const at = ['products', pi, 'variants', vi];
        if (variantKeys.has(variant.key)) {
          issue([...at, 'key'], `duplicate variant "${variant.key}"`);
        }
        variantKeys.add(variant.key);
        const entries = Object.entries(variant.attributes);
        if (entries.length === 0) {
          issue(
            [...at, 'attributes'],
            'a variant needs at least one clinical attribute',
          );
        }
        for (const [key, value] of entries) {
          const def = category?.attributes.find((a) => a.key === key);
          if (category && !def) {
            issue(
              [...at, 'attributes', key],
              `"${key}" is not an attribute of "${category.key}"`,
            );
            continue;
          }
          if (!def) continue;
          if (def.type === 'enum') {
            if (
              typeof value !== 'string' ||
              !def.values.some((v) => v.value === value)
            ) {
              issue(
                [...at, 'attributes', key],
                `"${typeof value === 'string' ? value : '(object)'}" is not an allowed value of "${key}" (use the canonical value, not an alias)`,
              );
            }
          } else if (
            typeof value === 'string' ||
            value.unit !== def.unit ||
            new D(value.amount).lte(0)
          ) {
            issue(
              [...at, 'attributes', key],
              `"${key}" must be { "amount": "<positive decimal>", "unit": "${def.unit}" }`,
            );
          }
        }
        const identity = canonicalJson(normalizeAttributes(variant.attributes));
        const twin = identities.get(identity);
        if (twin !== undefined) {
          issue(
            [...at, 'attributes'],
            `same clinical attributes as variant "${twin}" of this product`,
          );
        }
        identities.set(identity, variant.key);

        variant.identifiers.gtin.forEach((raw, gi) => {
          const gtin = normalizeGtin(raw);
          if (!isValidGtin(raw) || gtin === null) {
            issue(
              [...at, 'identifiers', 'gtin', gi],
              `"${raw}" is not a valid GTIN/EAN`,
            );
            return;
          }
          const owner = gtins.get(gtin);
          if (owner !== undefined && owner !== variant.key) {
            issue(
              [...at, 'identifiers', 'gtin', gi],
              `GTIN ${raw} already belongs to "${owner}"`,
            );
          }
          gtins.set(gtin, variant.key);
        });
        variant.identifiers.manufacturerCodes.forEach((raw, ci) => {
          const code = normalizeManufacturerCode(raw);
          if (code === null) {
            issue(
              [...at, 'identifiers', 'manufacturerCodes', ci],
              `"${raw}" is too short to be an identifier`,
            );
            return;
          }
          const scoped = `${product.brand}|${code}`;
          const owner = codes.get(scoped);
          if (owner !== undefined && owner !== variant.key) {
            issue(
              [...at, 'identifiers', 'manufacturerCodes', ci],
              `code ${raw} already belongs to "${owner}"`,
            );
          }
          codes.set(scoped, variant.key);
        });
      });
    });
  });

export type CanonicalFile = z.infer<typeof canonicalFileSchema>;
export type CanonicalCategoryEntry = CanonicalFile['categories'][number];
export type CanonicalProductEntry = CanonicalFile['products'][number];
export type CanonicalVariantEntry = CanonicalProductEntry['variants'][number];

/** Canonical form of a variant's attributes (decimals without trailing zeros). */
export function normalizeAttributes(
  attributes: Record<string, VariantAttributeValue>,
): Record<string, VariantAttributeValue> {
  const out: Record<string, VariantAttributeValue> = {};
  for (const key of Object.keys(attributes).sort()) {
    const value = attributes[key] as VariantAttributeValue;
    out[key] =
      typeof value === 'string'
        ? value
        : { amount: new D(value.amount).toFixed(), unit: value.unit };
  }
  return out;
}

export function categoryAttributeDefs(
  category: CanonicalCategoryEntry,
): AttributeDef[] {
  return category.attributes.map((attribute) => ({ ...attribute }));
}

export function parseCanonicalFile(content: string): CanonicalFile {
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    throw new Error('Canonical catalog is not valid JSON');
  }
  const result = canonicalFileSchema.safeParse(json);
  if (!result.success) {
    const detail = result.error.issues
      .map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid canonical catalog: ${detail}`);
  }
  return result.data;
}
