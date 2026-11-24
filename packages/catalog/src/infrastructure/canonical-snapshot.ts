import type { Prisma, PrismaClient } from '@dentsupply/db';
import type {
  AttributeDef,
  VariantAttributeValue,
} from '../domain/attributes.js';
import type { MatchVariant } from '../domain/matcher.js';

type Db = PrismaClient | Prisma.TransactionClient;

/** Active canonical variants, ready for the matcher. */
export async function loadMatchVariants(db: Db): Promise<MatchVariant[]> {
  const rows = await db.canonicalVariant.findMany({
    where: {
      active: true,
      product: { is: { active: true, category: { is: { active: true } } } },
    },
    include: {
      identifiers: true,
      product: { include: { brand: true, category: true } },
    },
    orderBy: { key: 'asc' },
  });
  return rows.map((row) => ({
    id: row.id,
    key: row.key,
    productId: row.productId,
    productKey: row.product.key,
    brandId: row.product.brandId,
    brandSlug: row.product.brand.slug,
    productLine: row.product.productLine,
    lineAliases: row.product.lineAliases,
    categoryKey: row.product.category.key,
    attributeDefs: row.product.category.attributes as unknown as AttributeDef[],
    attributes: row.attributes as unknown as Record<
      string,
      VariantAttributeValue
    >,
    gtins: row.identifiers.filter((i) => i.kind === 'GTIN').map((i) => i.value),
    manufacturerCodes: row.identifiers
      .filter((i) => i.kind === 'MANUFACTURER_CODE')
      .map((i) => i.value),
  }));
}
