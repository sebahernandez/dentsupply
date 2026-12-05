import { recognizeUnit } from '@dentsupply/catalog';
import type {
  OfferFacts,
  VariantFacts,
  OfferLevel,
  RequestedUnit,
  StockStateValue,
  TaxStatus,
} from '../domain/types.js';

/** What a stored item search tells the comparison (HU-043). */
export interface StoredItemSearch {
  /** SEARCHED only when the search really ran for the item (HU-021). */
  state: 'SEARCHED' | 'NOT_SEARCHED';
  offers: OfferFacts[];
  /** Catalog variants of the stored page that brought offers (HU-044). */
  variants: VariantFacts[];
  /**
   * Offers stored before the search kept the supplier id (HU-045). A
   * comparison cannot group them: it must ask for a refresh instead of
   * guessing by name.
   */
  offersWithoutSupplierId: number;
}

const obj = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
const str = (value: unknown): string | null =>
  typeof value === 'string' ? value : null;
const int = (value: unknown): number | null =>
  typeof value === 'number' && Number.isInteger(value) ? value : null;

const LEVELS = new Set<string>(['EXACT', 'POSSIBLE', 'ALTERNATIVE']);
const TAX = new Set<string>(['INCLUDED', 'EXCLUDED', 'UNKNOWN']);
const STOCK = new Set<string>(['CONFIRMED', 'REPORTED', 'UNKNOWN', 'STALE']);
const AVAILABILITY = new Set<string>([
  'AVAILABLE',
  'OUT_OF_STOCK',
  'BACKORDER',
]);

function readOffer(
  raw: unknown,
  variantId: string | null,
): {
  offer: OfferFacts | null;
  missing: boolean;
} {
  const o = obj(raw);
  const publicationId = str(o.publicationId);
  if (publicationId === null) return { offer: null, missing: false };
  const supplierId = str(o.supplierId);
  if (supplierId === null) return { offer: null, missing: true };
  const pack = obj(o.pack);
  const stock = obj(o.stock);
  const level = str(o.level);
  const tax = str(o.taxStatus);
  const stockState = str(stock.state);
  const availability = str(stock.availability);
  return {
    missing: false,
    offer: {
      publicationId,
      supplierId,
      supplierName: str(o.supplierName) ?? '',
      sourceName: str(o.sourceName) ?? '',
      title: str(o.title),
      code: str(o.code),
      brand: str(o.brand),
      variantId,
      level: level !== null && LEVELS.has(level) ? (level as OfferLevel) : null,
      price: str(o.price),
      currency: str(o.currency),
      taxStatus: tax !== null && TAX.has(tax) ? (tax as TaxStatus) : 'UNKNOWN',
      pack: {
        packType: str(pack.packType),
        unitsPerPack: int(pack.unitsPerPack),
        unitType: str(pack.unitType),
      },
      stock: {
        state:
          stockState !== null && STOCK.has(stockState)
            ? (stockState as StockStateValue)
            : 'UNKNOWN',
        availability:
          availability !== null && AVAILABILITY.has(availability)
            ? (availability as 'AVAILABLE' | 'OUT_OF_STOCK' | 'BACKORDER')
            : null,
      },
      shipping: str(o.shipping),
      verifiedAt: str(o.verifiedAt),
      stale: o.stale === true,
    },
  };
}

/**
 * Reads the stored search of one version item. Only an item whose search is
 * DONE and produced a real outcome counts as searched: PENDING, FAILED and
 * "not searchable" items are "sin búsqueda", never "sin ofertas".
 */
export function readStoredSearch(item: {
  searchStatus: string;
  search: unknown;
}): StoredItemSearch {
  const notSearched: StoredItemSearch = {
    state: 'NOT_SEARCHED',
    offers: [],
    variants: [],
    offersWithoutSupplierId: 0,
  };
  if (item.searchStatus !== 'DONE') return notSearched;
  const search = obj(item.search);
  const outcome = str(search.outcome);
  if (outcome === 'NO_RESULTS') return { ...notSearched, state: 'SEARCHED' };
  if (outcome !== 'RESULTS') return notSearched;

  const view = obj(search.view);
  const groups: {
    offers: unknown[];
    variant: { id: string; name: string } | null;
  }[] = [];
  for (const result of Array.isArray(view.results) ? view.results : []) {
    const r = obj(result);
    groups.push({
      offers: Array.isArray(r.offers) ? r.offers : [],
      variant:
        r.kind === 'VARIANT' && str(r.id) !== null
          ? { id: str(r.id) as string, name: str(r.name) ?? '' }
          : null,
    });
  }
  for (const alt of Array.isArray(obj(view.alternatives).items)
    ? (obj(view.alternatives).items as unknown[])
    : []) {
    const a = obj(alt);
    groups.push({
      offers: Array.isArray(a.offers) ? a.offers : [],
      variant: null,
    });
  }
  const seen = new Set<string>();
  const offers: OfferFacts[] = [];
  let missing = 0;
  const variants: VariantFacts[] = [];
  for (const group of groups) {
    let any = false;
    for (const raw of group.offers) {
      const { offer, missing: lacksSupplier } = readOffer(
        raw,
        group.variant?.id ?? null,
      );
      if (lacksSupplier) missing += 1;
      if (!offer || seen.has(offer.publicationId)) continue;
      seen.add(offer.publicationId);
      offers.push(offer);
      any = true;
    }
    if (
      any &&
      group.variant &&
      !variants.some((v) => v.variantId === group.variant?.id)
    ) {
      variants.push({ variantId: group.variant.id, name: group.variant.name });
    }
  }
  return {
    state: 'SEARCHED',
    offers,
    variants,
    offersWithoutSupplierId: missing,
  };
}

/** The unit written next to the quantity, as HU-025 recognizes it. */
export function resolveRequestedUnit(
  unit: string | null,
): RequestedUnit | null {
  if (unit === null) return null;
  const recognized = recognizeUnit(unit);
  return recognized === null
    ? null
    : { canonical: recognized.canonical, kind: recognized.kind };
}
