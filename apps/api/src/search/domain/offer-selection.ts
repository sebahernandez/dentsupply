import type { SourceKind } from '@dentsupply/db';

/** Where the data of an offer comes from (HU-042). */
export type DataOrigin = 'SUPPLIER_STORE' | 'PUBLIC_SITE';

/**
 * Data origin of a source: only a PUBLIC source reads the public pages of a
 * site; everything the supplier itself provides (its Shopify or WooCommerce
 * store through the authorized integration, or a file it supplied) is the
 * supplier's own data. It is derived from how the data was read, never from
 * who the supplier is or whether it pays.
 */
export function dataOriginOf(kind: SourceKind): DataOrigin {
  return kind === 'PUBLIC' ? 'PUBLIC_SITE' : 'SUPPLIER_STORE';
}

/** What the duplicate rule looks at, nothing about payment or supplier kind. */
export interface OfferFacts {
  supplierId: string;
  /** The source the publication was read from. */
  sourceId: string;
  /** Pack presentation: offers of different packs are different offers. */
  packKey: string;
  verifiedAt: Date | null;
  /** The stock of the offer is CONFIRMED (HU-035). */
  stockConfirmed: boolean;
  /** The link to the variant is EXACT (rather than POSSIBLE). */
  exact: boolean;
  publicationId: string;
}

const time = (date: Date | null): number =>
  date === null ? Number.NEGATIVE_INFINITY : date.getTime();

/** Negative when `a` is the better copy of the same offer than `b`. */
function compareCopies(a: OfferFacts, b: OfferFacts): number {
  const bySeen = time(b.verifiedAt) - time(a.verifiedAt);
  if (bySeen !== 0 && !Number.isNaN(bySeen)) return bySeen;
  return (
    Number(b.stockConfirmed) - Number(a.stockConfirmed) ||
    Number(b.exact) - Number(a.exact) ||
    (a.publicationId < b.publicationId
      ? -1
      : a.publicationId > b.publicationId
        ? 1
        : 0)
  );
}

/**
 * HU-042: when one supplier brings the same offer for a variant through two
 * sources (a private integration and a public source), only one is shown: the
 * one from the source whose copy was verified most recently; on a tie the one
 * whose stock is CONFIRMED; then the EXACT link; finally the lowest
 * publication id, so the choice is a pure function of the data.
 *
 * "The same offer" means the same supplier, the same variant and the same
 * pack presentation (a different pack of the same variant, HU-026, is another
 * offer), arriving through DIFFERENT sources. Several publications of one
 * source are distinct listings of the supplier's catalog and are all kept.
 * The order of the survivors follows the input order.
 */
export function pickOneOfferPerSupplier<T>(
  items: readonly T[],
  facts: (item: T) => OfferFacts,
): T[] {
  const bestSource = new Map<string, { item: T; sourceId: string }>();
  for (const item of items) {
    const f = facts(item);
    const key = `${f.supplierId}|${f.packKey}`;
    const current = bestSource.get(key);
    if (current === undefined || compareCopies(f, facts(current.item)) < 0) {
      bestSource.set(key, { item, sourceId: f.sourceId });
    }
  }
  return items.filter((item) => {
    const f = facts(item);
    return (
      bestSource.get(`${f.supplierId}|${f.packKey}`)?.sourceId === f.sourceId
    );
  });
}

/** A stable key of an offer's pack presentation. */
export function packKeyOf(pack: {
  packType: string | null;
  unitsPerPack: number | null;
  unitType: string | null;
  contentPerUnit: { amount: string; unit: string } | null;
}): string {
  return [
    pack.packType ?? '',
    pack.unitsPerPack ?? '',
    pack.unitType ?? '',
    pack.contentPerUnit
      ? `${Number(pack.contentPerUnit.amount)}${pack.contentPerUnit.unit}`
      : '',
  ].join('~');
}
