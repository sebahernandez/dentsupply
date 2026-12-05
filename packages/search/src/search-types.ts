import type { ContactChannelKind } from '@dentsupply/db';
import type { Facets } from './domain/ranking.js';

export type OfferLevel = 'EXACT' | 'POSSIBLE' | 'ALTERNATIVE';

export interface EvidenceView {
  /** Rule that produced the link (IDENTIFIER_GTIN, ATTRIBUTES_COMPLETE, MANUAL...). */
  rule: string;
  matchedFields: {
    field: string;
    publicationValue: string;
    variantValue: string;
  }[];
}

/**
 * Where the data of an offer comes from (HU-042). It is reliability
 * information, never payment information: nothing here says whether the
 * supplier is an associate, subscribed or external.
 */
export type DataOrigin = 'SUPPLIER_STORE' | 'PUBLIC_SITE';

export interface OfferView {
  publicationId: string;
  title: string | null;
  /**
   * Registered supplier (HU-045): comparisons group by this id, never by the
   * displayed name. Absent only in searches stored before it existed.
   */
  supplierId: string;
  supplierName: string;
  sourceName: string;
  /** SKU, manufacturer code or GTIN of the publication, as declared. */
  code: string | null;
  /** Brand name when the brand is known (matched or corrected), else null. */
  brand: string | null;
  /**
   * SUPPLIER_STORE: read from the supplier's own store through its
   * authorized integration or an import file it supplied. PUBLIC_SITE: read
   * from the public pages of its site. The ONLY source-derived label shown.
   */
  dataOrigin: DataOrigin;
  /** Null for "sin clasificar" publications. */
  level: OfferLevel | null;
  /** Only EXACT may be preselected (HU-004). */
  preselectable: boolean;
  evidence: EvidenceView | null;
  /** POSSIBLE: attributes of the variant the publication does not declare. */
  differences: { key: string; label: string }[];
  /** Exact decimal string; null shows as "Precio por consultar". */
  price: string | null;
  currency: string | null;
  taxStatus: 'INCLUDED' | 'EXCLUDED' | 'UNKNOWN';
  /** Only when the units per pack are known; never rounded. */
  pricePerUnit: string | null;
  pack: {
    packType: string | null;
    unitsPerPack: number | null;
    unitType: string | null;
    contentPerUnit: { amount: string; unit: string } | null;
  };
  /**
   * Stock as a professional may see it (HU-035): CONFIRMED (the supplier's
   * store tracks it), REPORTED (availability without a verifiable quantity),
   * UNKNOWN or STALE (never shown as available). There is NO quantity here,
   * and no free text the source declared, on purpose.
   */
  stock: {
    state: 'CONFIRMED' | 'REPORTED' | 'UNKNOWN' | 'STALE';
    availability: 'AVAILABLE' | 'OUT_OF_STOCK' | 'BACKORDER' | null;
  };
  /** Null shows as "por confirmar con el proveedor". */
  shipping: string | null;
  verifiedAt: string | null;
  /** The price (and stock) is outdated: HU-034, 72 hours or a failed sync. */
  stale: boolean;
  contact: {
    /** Prefilled text: product name and code only. */
    message: string;
    channels: { kind: ContactChannelKind; href: string }[];
  };
}

export interface VariantResultView {
  kind: 'VARIANT';
  id: string;
  name: string;
  brand: { slug: string; name: string };
  line: string;
  category: { key: string; name: string };
  attributes: { key: string; label: string; value: string }[];
  offers: OfferView[];
}

export interface UnclassifiedResultView {
  kind: 'UNCLASSIFIED';
  id: string;
  /** "sin clasificar": no canonical product and no match level. */
  label: 'sin clasificar';
  title: string | null;
  brand: { slug: string; name: string } | null;
  offers: OfferView[];
}

export interface AlternativeResultView {
  kind: 'ALTERNATIVE';
  level: 'ALTERNATIVE';
  preselectable: false;
  warningKey: string;
  id: string;
  name: string;
  brand: { slug: string; name: string };
  line: string;
  category: { key: string; name: string };
  attributes: { key: string; label: string; value: string }[];
  /** Variants of this page the alternative stands for. */
  alternativeTo: string[];
  offers: OfferView[];
}

export type ResultView = VariantResultView | UnclassifiedResultView;

export interface SearchPageView {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  results: ResultView[];
  alternatives: { warningKey: string; items: AlternativeResultView[] };
  facets: Facets;
  /** "partial" when a source involved in the results failed its last sync. */
  coverage: 'complete' | 'partial';
  partialSources: { name: string; supplierName: string }[];
}
