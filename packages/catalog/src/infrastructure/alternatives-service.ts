import type { PrismaClient } from '@dentsupply/db';
import type { VariantAttributeValue } from '../domain/attributes.js';

/** Message key the UI must show next to every ALTERNATIVE (HU-004, HU-027). */
export const ALTERNATIVE_WARNING_KEY =
  'catalog.alternative.not_clinically_equivalent';

export interface AlternativeEntry {
  level: 'ALTERNATIVE';
  warningKey: typeof ALTERNATIVE_WARNING_KEY;
  variant: {
    id: string;
    key: string;
    attributes: Record<string, VariantAttributeValue>;
  };
  product: {
    key: string;
    name: string;
    line: string;
    brand: { slug: string; name: string };
  };
  /** Searchable publications currently linked to the alternative variant. */
  publications: { publicationId: string; linkLevel: 'EXACT' | 'POSSIBLE' }[];
}

export interface AlternativesResult {
  variantId: string;
  category: { key: string; name: string };
  warningKey: typeof ALTERNATIVE_WARNING_KEY;
  alternatives: AlternativeEntry[];
}

/**
 * ALTERNATIVE (HU-027) is not a publication link and never comes from text
 * similarity: it is derived from the functional category that staff assigned
 * to the products in the canonical file. The alternatives of a variant are the
 * active variants of OTHER products (another line or another brand) in the
 * same category, together with their linked publications.
 */
export class AlternativesService {
  constructor(private readonly prisma: PrismaClient) {}

  async alternativesFor(variantId: string): Promise<AlternativesResult | null> {
    const base = await this.prisma.canonicalVariant.findUnique({
      where: { id: variantId },
      include: { product: { include: { category: true } } },
    });
    if (
      !base ||
      !base.active ||
      !base.product.active ||
      !base.product.category.active
    ) {
      return null;
    }
    const others = await this.prisma.canonicalVariant.findMany({
      where: {
        active: true,
        product: {
          is: {
            active: true,
            categoryId: base.product.categoryId,
            id: { not: base.productId },
          },
        },
      },
      include: {
        product: { include: { brand: true } },
        links: {
          where: {
            validTo: null,
            publication: { is: { status: 'ACTIVE' } },
          },
          select: { publicationId: true, level: true },
          orderBy: { publicationId: 'asc' },
        },
      },
      orderBy: { key: 'asc' },
    });
    return {
      variantId,
      category: {
        key: base.product.category.key,
        name: base.product.category.name,
      },
      warningKey: ALTERNATIVE_WARNING_KEY,
      alternatives: others.map((other) => ({
        level: 'ALTERNATIVE',
        warningKey: ALTERNATIVE_WARNING_KEY,
        variant: {
          id: other.id,
          key: other.key,
          attributes: other.attributes as unknown as Record<
            string,
            VariantAttributeValue
          >,
        },
        product: {
          key: other.product.key,
          name: other.product.name,
          line: other.product.productLine,
          brand: {
            slug: other.product.brand.slug,
            name: other.product.brand.name,
          },
        },
        publications: other.links.flatMap((link) =>
          link.level
            ? [{ publicationId: link.publicationId, linkLevel: link.level }]
            : [],
        ),
      })),
    };
  }
}
