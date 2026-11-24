import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { Prisma, type PrismaClient } from '@dentsupply/db';
import { canonicalJson } from '../domain/canonical-json.js';
import {
  categoryAttributeDefs,
  normalizeAttributes,
  parseCanonicalFile,
  type CanonicalFile,
} from '../domain/canonical-schema.js';
import {
  normalizeGtin,
  normalizeManufacturerCode,
} from '../domain/identifiers.js';
import type { JsonValue } from '../domain/types.js';
import { withAdvisoryLock } from './advisory-lock.js';

export const CANONICAL_LOCK = 'catalog.canonical';

export interface EntityCounts {
  created: number;
  updated: number;
  reactivated: number;
  /** In the database but no longer in the file: deactivated, never deleted. */
  deactivated: number;
  unchanged: number;
}

export interface CanonicalLoadResult {
  fileHash: string;
  categories: EntityCounts;
  products: EntityCounts;
  variants: EntityCounts;
  identifiers: { added: number; removed: number };
  /** Keys deactivated by this load, for the operator to review. */
  deactivatedKeys: {
    categories: string[];
    products: string[];
    variants: string[];
  };
  /** Whether anything changed (a matching run is only needed then). */
  changed: boolean;
}

export class CanonicalLoadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CanonicalLoadError';
  }
}

const counts = (): EntityCounts => ({
  created: 0,
  updated: 0,
  reactivated: 0,
  deactivated: 0,
  unchanged: 0,
});

const sameList = (a: readonly string[], b: readonly string[]) =>
  JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

interface DesiredIdentifier {
  kind: 'GTIN' | 'MANUFACTURER_CODE';
  scope: string;
  value: string;
}
const identifierKey = (i: DesiredIdentifier) =>
  `${i.kind}|${i.scope}|${i.value}`;

/**
 * Idempotent loader of the curated canonical catalog (HU-026). Creates or
 * updates categories, products, variants and their identifiers inside one
 * transaction and audits every change. Nothing is ever deleted: entries that
 * disappear from the file are deactivated and reported. Only staff run this
 * (CLI on the server); matching never creates canonical data.
 */
export class CanonicalLoader {
  constructor(private readonly prisma: PrismaClient) {}

  async loadFromPath(
    path: string,
    operator = 'cli',
  ): Promise<CanonicalLoadResult> {
    const content = await readFile(path, 'utf8');
    return this.load(parseCanonicalFile(content), operator, content);
  }

  async load(
    file: CanonicalFile,
    operator = 'cli',
    rawContent?: string,
  ): Promise<CanonicalLoadResult> {
    const fileHash = createHash('sha256')
      .update(rawContent ?? canonicalJson(file as unknown as JsonValue))
      .digest('hex');
    return withAdvisoryLock(this.prisma, CANONICAL_LOCK, () =>
      this.prisma.$transaction(
        (tx) => this.apply(tx, file, operator, fileHash),
        {
          timeout: 120_000,
        },
      ),
    );
  }

  private async apply(
    tx: Prisma.TransactionClient,
    file: CanonicalFile,
    operator: string,
    fileHash: string,
  ): Promise<CanonicalLoadResult> {
    const result: CanonicalLoadResult = {
      fileHash,
      categories: counts(),
      products: counts(),
      variants: counts(),
      identifiers: { added: 0, removed: 0 },
      deactivatedKeys: { categories: [], products: [], variants: [] },
      changed: false,
    };
    const audit = async (
      action: string,
      targetType: string,
      targetId: string,
      metadata: Record<string, unknown>,
    ) => {
      result.changed = true;
      await tx.auditEvent.create({
        data: {
          action: `catalog.canonical.${action}`,
          result: 'success',
          targetType,
          targetId,
          metadata: {
            operator,
            fileHash,
            ...metadata,
          } as Prisma.InputJsonObject,
        },
      });
    };

    const brands = new Map(
      (await tx.brand.findMany({ select: { id: true, slug: true } })).map(
        (b) => [b.slug, b.id] as const,
      ),
    );
    const missing = [
      ...new Set(
        file.products.map((p) => p.brand).filter((slug) => !brands.has(slug)),
      ),
    ];
    if (missing.length > 0) {
      throw new CanonicalLoadError(
        `Unknown brand(s): ${missing.join(', ')}. Load the brand dictionary first.`,
      );
    }

    // ---- categories -----------------------------------------------------
    const existingCategories = new Map(
      (await tx.canonicalCategory.findMany()).map((c) => [c.key, c] as const),
    );
    const categoryIds = new Map<string, string>();
    for (const entry of file.categories) {
      const attributes = categoryAttributeDefs(
        entry,
      ) as unknown as Prisma.InputJsonValue;
      const current = existingCategories.get(entry.key);
      if (!current) {
        const created = await tx.canonicalCategory.create({
          data: { key: entry.key, name: entry.name, attributes },
        });
        categoryIds.set(entry.key, created.id);
        result.categories.created += 1;
        await audit('category_created', 'canonical_category', created.id, {
          key: entry.key,
          after: { name: entry.name },
        });
        continue;
      }
      categoryIds.set(entry.key, current.id);
      const attributesChanged =
        canonicalJson(current.attributes as JsonValue) !==
        canonicalJson(attributes as JsonValue);
      const nameChanged = current.name !== entry.name;
      if (!nameChanged && !attributesChanged && current.active) {
        result.categories.unchanged += 1;
        continue;
      }
      await tx.canonicalCategory.update({
        where: { id: current.id },
        data: { name: entry.name, attributes, active: true },
      });
      if (!current.active) {
        result.categories.reactivated += 1;
        await audit('category_reactivated', 'canonical_category', current.id, {
          key: entry.key,
        });
      }
      if (nameChanged || attributesChanged) {
        result.categories.updated += 1;
        await audit('category_updated', 'canonical_category', current.id, {
          key: entry.key,
          ...(nameChanged
            ? { before: { name: current.name }, after: { name: entry.name } }
            : {}),
          attributesChanged,
        });
      }
    }

    // ---- products -------------------------------------------------------
    const existingProducts = new Map(
      (await tx.canonicalProduct.findMany()).map((p) => [p.key, p] as const),
    );
    const productIds = new Map<string, string>();
    for (const entry of file.products) {
      const data = {
        name: entry.name,
        brandId: brands.get(entry.brand) as string,
        productLine: entry.line,
        lineAliases: entry.lineAliases,
        categoryId: categoryIds.get(entry.category) as string,
      };
      const current = existingProducts.get(entry.key);
      if (!current) {
        const created = await tx.canonicalProduct.create({
          data: { key: entry.key, ...data },
        });
        productIds.set(entry.key, created.id);
        result.products.created += 1;
        await audit('product_created', 'canonical_product', created.id, {
          key: entry.key,
          after: {
            brand: entry.brand,
            line: entry.line,
            category: entry.category,
          },
        });
        continue;
      }
      productIds.set(entry.key, current.id);
      const changed =
        current.name !== data.name ||
        current.brandId !== data.brandId ||
        current.productLine !== data.productLine ||
        !sameList(current.lineAliases, data.lineAliases) ||
        current.categoryId !== data.categoryId;
      if (!changed && current.active) {
        result.products.unchanged += 1;
        continue;
      }
      await tx.canonicalProduct.update({
        where: { id: current.id },
        data: { ...data, active: true },
      });
      if (!current.active) {
        result.products.reactivated += 1;
        await audit('product_reactivated', 'canonical_product', current.id, {
          key: entry.key,
        });
      }
      if (changed) {
        result.products.updated += 1;
        await audit('product_updated', 'canonical_product', current.id, {
          key: entry.key,
          before: { name: current.name, line: current.productLine },
          after: {
            name: data.name,
            line: data.productLine,
            category: entry.category,
            brand: entry.brand,
          },
        });
      }
    }

    // ---- variants -------------------------------------------------------
    const existingVariants = new Map(
      (
        await tx.canonicalVariant.findMany({ include: { identifiers: true } })
      ).map((v) => [v.key, v] as const),
    );
    interface Pending {
      variantId: string;
      key: string;
      desired: DesiredIdentifier[];
    }
    const pending: Pending[] = [];
    const fileVariantKeys = new Set<string>();
    for (const product of file.products) {
      for (const entry of product.variants) {
        fileVariantKeys.add(entry.key);
        const attributes = normalizeAttributes(entry.attributes);
        const attributesJson = attributes as unknown as Prisma.InputJsonValue;
        const productId = productIds.get(product.key) as string;
        const current = existingVariants.get(entry.key);
        const desired: DesiredIdentifier[] = [
          ...entry.identifiers.gtin.map((raw) => ({
            kind: 'GTIN' as const,
            scope: '',
            value: normalizeGtin(raw) as string,
          })),
          ...entry.identifiers.manufacturerCodes.map((raw) => ({
            kind: 'MANUFACTURER_CODE' as const,
            scope: product.brand,
            value: normalizeManufacturerCode(raw) as string,
          })),
        ];
        let variantId: string;
        if (!current) {
          const created = await tx.canonicalVariant.create({
            data: { key: entry.key, productId, attributes: attributesJson },
          });
          variantId = created.id;
          result.variants.created += 1;
          await audit('variant_created', 'canonical_variant', created.id, {
            key: entry.key,
            product: product.key,
            after: { attributes },
          });
        } else {
          variantId = current.id;
          const attributesChanged =
            canonicalJson(current.attributes as JsonValue) !==
            canonicalJson(attributes as unknown as JsonValue);
          const moved = current.productId !== productId;
          if (!attributesChanged && !moved && current.active) {
            result.variants.unchanged += 1;
          } else {
            await tx.canonicalVariant.update({
              where: { id: current.id },
              data: { productId, attributes: attributesJson, active: true },
            });
            if (!current.active) {
              result.variants.reactivated += 1;
              await audit(
                'variant_reactivated',
                'canonical_variant',
                current.id,
                { key: entry.key },
              );
            }
            if (attributesChanged || moved) {
              result.variants.updated += 1;
              await audit('variant_updated', 'canonical_variant', current.id, {
                key: entry.key,
                product: product.key,
                before: { attributes: current.attributes },
                after: { attributes },
              });
            }
          }
        }
        pending.push({ variantId, key: entry.key, desired });
      }
    }

    // ---- identifiers (removals first: a code may move between variants) -
    const toAdd: (Pending & { add: DesiredIdentifier[] })[] = [];
    for (const item of pending) {
      const existing = existingVariants.get(item.key)?.identifiers ?? [];
      const wanted = new Set(item.desired.map(identifierKey));
      const stale = existing.filter(
        (i) =>
          !wanted.has(
            identifierKey({ kind: i.kind, scope: i.scope, value: i.value }),
          ),
      );
      if (stale.length > 0) {
        await tx.variantIdentifier.deleteMany({
          where: { id: { in: stale.map((i) => i.id) } },
        });
        result.identifiers.removed += stale.length;
        await audit(
          'identifiers_removed',
          'canonical_variant',
          item.variantId,
          {
            key: item.key,
            removed: stale.map((i) => ({ kind: i.kind, value: i.value })),
          },
        );
      }
      const have = new Set(
        existing.map((i) =>
          identifierKey({ kind: i.kind, scope: i.scope, value: i.value }),
        ),
      );
      toAdd.push({
        ...item,
        add: item.desired.filter((d) => !have.has(identifierKey(d))),
      });
    }
    // Variants that left the file free their identifiers too (they may move
    // to a new variant); the audit event keeps what they were.
    for (const variant of existingVariants.values()) {
      if (fileVariantKeys.has(variant.key) || variant.identifiers.length === 0)
        continue;
      await tx.variantIdentifier.deleteMany({
        where: { variantId: variant.id },
      });
      result.identifiers.removed += variant.identifiers.length;
      await audit('identifiers_removed', 'canonical_variant', variant.id, {
        key: variant.key,
        removed: variant.identifiers.map((i) => ({
          kind: i.kind,
          value: i.value,
        })),
      });
    }
    for (const item of toAdd) {
      if (item.add.length === 0) continue;
      await tx.variantIdentifier.createMany({
        data: item.add.map((i) => ({ variantId: item.variantId, ...i })),
      });
      result.identifiers.added += item.add.length;
      await audit('identifiers_added', 'canonical_variant', item.variantId, {
        key: item.key,
        added: item.add.map((i) => ({ kind: i.kind, value: i.value })),
      });
    }

    // ---- deactivate what the file no longer lists (never delete) --------
    const fileProductKeys = new Set(file.products.map((p) => p.key));
    const fileCategoryKeys = new Set(file.categories.map((c) => c.key));
    for (const variant of existingVariants.values()) {
      if (fileVariantKeys.has(variant.key) || !variant.active) continue;
      await tx.canonicalVariant.update({
        where: { id: variant.id },
        data: { active: false },
      });
      result.variants.deactivated += 1;
      result.deactivatedKeys.variants.push(variant.key);
      await audit('variant_deactivated', 'canonical_variant', variant.id, {
        key: variant.key,
      });
    }
    for (const product of existingProducts.values()) {
      if (fileProductKeys.has(product.key) || !product.active) continue;
      await tx.canonicalProduct.update({
        where: { id: product.id },
        data: { active: false },
      });
      result.products.deactivated += 1;
      result.deactivatedKeys.products.push(product.key);
      await audit('product_deactivated', 'canonical_product', product.id, {
        key: product.key,
      });
    }
    for (const category of existingCategories.values()) {
      if (fileCategoryKeys.has(category.key) || !category.active) continue;
      await tx.canonicalCategory.update({
        where: { id: category.id },
        data: { active: false },
      });
      result.categories.deactivated += 1;
      result.deactivatedKeys.categories.push(category.key);
      await audit('category_deactivated', 'canonical_category', category.id, {
        key: category.key,
      });
    }
    return result;
  }
}
