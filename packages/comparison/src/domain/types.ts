/**
 * Pure model of the dual comparison (HU-043..HU-047). Nothing here knows about
 * the database, HTTP or the clock: every function is a deterministic
 * transformation of the offers stored in a confirmed list version.
 */

export type OfferLevel = 'EXACT' | 'POSSIBLE' | 'ALTERNATIVE';

/** Level a professional can approve (HU-046). Unclassified counts as POSSIBLE. */
export type ApprovalLevel = 'POSSIBLE' | 'ALTERNATIVE' | 'UNCLASSIFIED';

export type TaxStatus = 'INCLUDED' | 'EXCLUDED' | 'UNKNOWN';

export type StockStateValue = 'CONFIRMED' | 'REPORTED' | 'UNKNOWN' | 'STALE';

/** The only currency compared in the pilot (HU-044). */
export const COMPARISON_CURRENCY = 'CLP';

/** HU-034: prices verified more than this long ago are outdated. */
export const STALE_AFTER_MS = 72 * 3_600_000;

export interface PackFacts {
  packType: string | null;
  unitsPerPack: number | null;
  unitType: string | null;
}

/** An offer exactly as the stored search of the version holds it. */
export interface OfferFacts {
  publicationId: string;
  supplierId: string;
  supplierName: string;
  sourceName: string;
  title: string | null;
  code: string | null;
  brand: string | null;
  /**
   * Catalog variant whose result group the offer came from (HU-044). Null for
   * "sin clasificar" and alternative offers: they belong to no variant.
   */
  variantId: string | null;
  /** Null for "sin clasificar". */
  level: OfferLevel | null;
  /** Decimal string; null, zero or negative means "Precio por consultar". */
  price: string | null;
  currency: string | null;
  taxStatus: TaxStatus;
  pack: PackFacts;
  stock: {
    state: StockStateValue;
    availability: 'AVAILABLE' | 'OUT_OF_STOCK' | 'BACKORDER' | null;
  };
  /** What the source declared; never summed (HU-044). */
  shipping: string | null;
  verifiedAt: string | null;
  /** Outdated at search time or by the 72 hour rule at comparison time. */
  stale: boolean;
}

/** The unit the user wrote next to the quantity, as HU-025 recognizes it. */
export interface RequestedUnit {
  canonical: string;
  kind: 'PACKAGING' | 'MEASURE';
}

/** How an offer entered the comparison. */
export type OfferStatus =
  /** Priced in CLP and the packs needed are known: it competes. */
  | 'COMPUTED'
  /** Price absent, zero or negative: covers the item, costs nothing known. */
  | 'PRICE_ON_REQUEST'
  /** Units do not match the pack: shown, outside the subtotal. */
  | 'UNIT_NOT_COMPARABLE'
  /** "otra moneda, no comparada": neither competes nor covers. */
  | 'OTHER_CURRENCY';

export interface Leftover {
  amount: string;
  unit: string;
}

/** An eligible offer with the numbers computed for the requested quantity. */
export interface ParticipatingOffer extends OfferFacts {
  status: OfferStatus;
  /** Whole packs needed; null when not computable. */
  packs: string | null;
  /** Exact decimal string; null unless status is COMPUTED. */
  cost: string | null;
  leftover: Leftover | null;
  /** True when the offer is not EXACT and runs on an approval (HU-046). */
  approved: boolean;
  /** Id of the approval that made it eligible. */
  approvalId: string | null;
}

export type NoOfferReason =
  | 'NOT_SEARCHED'
  /** The stored search has several variants and none was chosen (HU-044). */
  | 'CHOOSE_VARIANT'
  | 'NO_RESULTS'
  | 'ONLY_UNAPPROVED'
  | 'PRICE_ON_REQUEST'
  | 'UNIT_NOT_COMPARABLE'
  | 'OTHER_CURRENCY_ONLY';

/** Why an item has no (priced) winner. Also the reason of an empty line. */
export type NoWinnerReason = NoOfferReason;

export interface AvailableToApprove {
  publicationId: string;
  level: ApprovalLevel;
  title: string | null;
  supplierName: string;
}

/** A catalog variant that brought offers to the stored search of an item. */
export interface VariantFacts {
  variantId: string;
  name: string;
}

/** A variant of the item and whether the owner accepted it. */
export interface ItemVariant extends VariantFacts {
  chosen: boolean;
}

/** Everything the comparison needs about one list item (HU-050 snapshot). */
export interface ItemEvaluation {
  itemId: string;
  position: number;
  description: string;
  quantity: string;
  unit: string | null;
  searchState: 'SEARCHED' | 'NOT_SEARCHED';
  /** Variants the stored search returned with offers (see open question). */
  variantCount: number;
  /** Variants of the stored search with offers, and the owner's choice. */
  variants: ItemVariant[];
  /**
   * HU-044: with several variants the item takes part only through the
   * variants the owner chose. `required` means none is chosen (or none of the
   * chosen ones still appears): the item does not participate at all.
   * `unavailable` are chosen variants that no longer appear: no effect.
   */
  variantChoice: {
    required: boolean;
    chosen: string[];
    unavailable: { choiceId: string; variantId: string }[];
  };
  /** Offers that participated, fully copied. */
  offers: ParticipatingOffer[];
  /** Offers that did not: only how many and why (HU-050). */
  nonParticipating: {
    count: number;
    reason: 'NOT_APPROVED';
    /** Offers kept out because their variant was not chosen (HU-044). */
    notChosenVariant: number;
    byLevel: Record<ApprovalLevel, number>;
    availableToApprove: AvailableToApprove[];
  };
  /** Approvals whose offer is no longer among the stored results (HU-046). */
  approvalsUnavailable: { approvalId: string; publicationId: string }[];
}

export type Strategy = 'MIN_COST' | 'MIN_SUPPLIERS';

/** Supplier-level shipping text is constant: it is never computed (HU-044). */
export const SHIPPING_TO_CONFIRM = 'TO_CONFIRM_WITH_SUPPLIER' as const;

export interface PlanLine {
  itemId: string;
  position: number;
  /** Null when the item is not assigned. */
  publicationId: string | null;
  supplierId: string | null;
  supplierName: string | null;
  status: OfferStatus | null;
  packs: string | null;
  cost: string | null;
  leftover: Leftover | null;
  taxStatus: TaxStatus | null;
  stale: boolean;
  /** Why there is no offer: no winner (strategy) or left empty (selection). */
  unassignedReason: NoWinnerReason | 'LEFT_UNASSIGNED' | null;
}

export interface SupplierSubtotal {
  supplierId: string;
  supplierName: string;
  itemCount: number;
  pricedItems: number;
  unpricedItems: number;
  /** Sum of the known costs; shipping is never included. */
  subtotal: string;
  shipping: typeof SHIPPING_TO_CONFIRM;
}

export type PlanWarning =
  | { code: 'INCOMPLETE_TOTAL'; missingItems: number; unpricedItems: number }
  | { code: 'STALE_PRICES'; lines: number }
  | { code: 'MIXED_TAX'; statuses: TaxStatus[] }
  | { code: 'NOT_SEARCHED'; items: number };

export interface Plan {
  lines: PlanLine[];
  suppliers: SupplierSubtotal[];
  coverage: { covered: number; total: number };
  supplierCount: number;
  /** Sum of the costs known in CLP; null when nothing is costed. */
  knownTotal: string;
  costedItems: number;
  warnings: PlanWarning[];
}

export interface StrategyOutcome {
  strategy: Strategy;
  /** HU-045: more than 20 candidate suppliers, so a heuristic ran. */
  approximate: boolean;
  /** publicationId (or null) chosen for each item id. */
  picks: Record<string, string | null>;
  plan: Plan;
  /** Only for MIN_SUPPLIERS: transparency against the lowest-cost strategy. */
  versusMinCost: {
    /** known total of this strategy minus the lowest-cost one. */
    costDifference: string;
    /** suppliers of the lowest-cost strategy minus this one's. */
    suppliersFewer: number;
    /** The known totals do not add up the same items. */
    differentCostedItems: boolean;
  } | null;
}
