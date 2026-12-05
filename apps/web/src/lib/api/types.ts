// Response shapes of the DentSupply API (apps/api). Dates travel as ISO strings.

export type SpecialtyKey = string;

export interface SpecialtyOption {
  key: SpecialtyKey;
  label: string;
}

export type AccountType = 'PROFESSIONAL' | 'SUPPLIER';

export interface Profile {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  /** Null until the account chooses its type (Google sign-ups). */
  accountType: AccountType | null;
  specialty: SpecialtyKey | null;
  specialtyLabel: string | null;
  profileComplete: boolean;
  hasPassword: boolean;
  googleLinked: boolean;
}

export interface SessionSummary {
  id: string;
  current: boolean;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
  ipAddress: string | null;
  userAgent: string | null;
}

export type ClinicRole = 'ADMIN' | 'MEMBER';

export interface Clinic {
  id: string;
  name: string;
  rut: string | null;
  createdAt: string;
}

export interface MyClinic extends Clinic {
  role: ClinicRole;
  joinedAt: string;
}

export interface Member {
  /** Membership id (not the user id). */
  id: string;
  name: string;
  email: string;
  specialty: SpecialtyKey | null;
  role: ClinicRole;
  joinedAt: string;
}

export type InvitationStatus = 'PENDING' | 'REJECTED' | 'REVOKED' | 'EXPIRED';

export interface Invitation {
  id: string;
  email: string;
  role: ClinicRole;
  status: InvitationStatus;
  expiresAt: string;
  createdAt: string;
}

export type InvitationLookup =
  { valid: true; clinicName: string; role: ClinicRole } | { valid: false };

// ---------------------------------------------------------------------------
// Catalog review (HU-029). Mirrors apps/api/src/catalog-review.
// ---------------------------------------------------------------------------

export interface Capabilities {
  catalogReview: boolean;
  platformAdmin: boolean;
}

// --- Suppliers (HU-038..HU-041). Mirrors apps/api/src/suppliers. -----------

export type SupplierPlatform = 'SHOPIFY' | 'WOOCOMMERCE' | 'OTHER' | 'NONE';
export type SupplierRequestStatus =
  'PENDING' | 'APPROVED' | 'REJECTED' | 'CANCELLED';
export type SupplierRole = 'OWNER' | 'MANAGER' | 'VIEWER';

export interface SupplierRequest {
  id: string;
  status: SupplierRequestStatus;
  legalName: string;
  rut: string;
  website: string;
  contactName: string;
  contactPhone: string;
  platform: SupplierPlatform;
  message: string | null;
  createdAt: string;
  decidedAt: string | null;
  /** Only present when the request was rejected. */
  rejectionReason: string | null;
}

export interface SupplierRequestInput {
  legalName: string;
  rut: string;
  website: string;
  contactName: string;
  contactPhone: string;
  platform: SupplierPlatform;
  message?: string;
}

export interface SubscriptionSummary {
  state: 'ACTIVE' | 'UPCOMING' | 'EXPIRED' | 'NONE';
  validUntil: string | null;
  startsAt: string | null;
}

export interface MySupplier {
  id: string;
  name: string;
  role: SupplierRole;
  subscription: SubscriptionSummary;
}

export type SupplierInvitationLookup =
  { valid: true; supplierName: string; role: SupplierRole } | { valid: false };

export type ReviewReasonCode =
  | 'UNKNOWN_PACK_SIZE'
  | 'AMBIGUOUS_PRESENTATION'
  | 'AMBIGUOUS_PRICE'
  | 'IDENTIFIER_CONFLICT'
  | 'TIE'
  | 'USER_REPORTED';

export type NormalizationReason = Extract<
  ReviewReasonCode,
  'UNKNOWN_PACK_SIZE' | 'AMBIGUOUS_PRESENTATION' | 'AMBIGUOUS_PRICE'
>;

export type MatchLevel = 'EXACT' | 'POSSIBLE';
export type LinkOrigin = 'AUTO' | 'MANUAL';
export type BaseUnit = 'G' | 'ML' | 'MM' | 'UNIT';

export interface ReviewReasonItem {
  code: ReviewReasonCode;
  label: string;
}

export interface LinkSummary {
  variantKey: string | null;
  level: MatchLevel | null;
  origin: LinkOrigin;
}

export interface QueueItem {
  publicationId: string;
  title: string | null;
  sku: string | null;
  brandRaw: string | null;
  status: string;
  supplierName: string;
  sourceName: string;
  firstImportedAt: string;
  reasons: ReviewReasonItem[];
  /** How many professionals reported it. Never who. */
  reportCount: number;
  reportComments: string[];
  currentLink: LinkSummary | null;
}

export interface QueuePage {
  items: QueueItem[];
  nextCursor: string | null;
}

export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export interface LinkHistoryEntry {
  id: string;
  variant: { id: string; key: string } | null;
  level: MatchLevel | null;
  origin: LinkOrigin;
  /** Matcher evidence (AUTO) or `{ rule: 'MANUAL', decision }` (MANUAL). */
  evidence: JsonValue;
  rulesVersion: string;
  reason: string | null;
  decidedBy: { id: string; name: string } | null;
  validFrom: string;
  validTo: string | null;
}

export interface NormalizationView {
  brandId: string | null;
  packType: string | null;
  unitsPerPack: number | null;
  unitType: string | null;
  contentPerUnit: string | null;
  contentUnit: BaseUnit | null;
}

export type DeclaredStockState =
  'IN_STOCK' | 'OUT_OF_STOCK' | 'BACKORDER' | 'UNKNOWN';

/**
 * Stock as presented to professionals: how far it can be trusted and, when it
 * can, its availability. There is deliberately no quantity here (HU-035).
 */
export interface StockView {
  state: 'CONFIRMED' | 'REPORTED' | 'UNKNOWN' | 'STALE';
  availability: 'AVAILABLE' | 'OUT_OF_STOCK' | 'BACKORDER' | null;
}

/** Staff review offer: it may show the exact quantity (staff only). */
export interface OfferView {
  price: string | null;
  currency: string | null;
  currencyDeclared: string | null;
  taxStatus: TaxStatus;
  /** Declared availability. */
  stockState: DeclaredStockState;
  stockReported: string | null;
  /** Exact quantity as declared. STAFF ONLY. */
  stockQuantity: string | null;
  inventoryTracked: boolean;
  /** The same derived presentation professionals get. */
  stock: StockView;
  stale: boolean;
  shipping: string | null;
  verifiedAt: string;
  validFrom: string;
}

export interface PriceHistoryEntry {
  price: string | null;
  currency: string | null;
  taxStatus: TaxStatus;
  stockReported: string | null;
  stockState: DeclaredStockState;
  validFrom: string;
  validTo: string;
}

export interface VersionProvenance {
  sourceKind: string | null;
  endpoint: string | null;
  apiVersion: string | null;
  fetchedAt: string | null;
  mapperVersion: string | null;
}

export interface PublicationReviewDetail {
  publication: {
    id: string;
    title: string | null;
    sku: string | null;
    url: string | null;
    brandRaw: string | null;
    gtin: string | null;
    manufacturerCode: string | null;
    status: string;
    supplierName: string;
    sourceName: string;
    firstImportedAt: string;
    lastSeenAt: string;
  };
  normalization: {
    normalizerVersion: string;
    brandMatch: string;
    automatic: NormalizationView;
    override: NormalizationView;
    effective: NormalizationView;
    brand: {
      automatic: string | null;
      override: string | null;
      effective: string | null;
    };
    resolvedReasons: string[];
  };
  offer: OfferView | null;
  reasons: ReviewReasonItem[];
  reports: {
    count: number;
    comments: { comment: string; createdAt: string }[];
  };
  matchState: {
    outcome: string;
    reasons: string[];
    detail: JsonValue;
    rulesVersion: string;
    evaluatedAt: string;
  } | null;
  /** Newest first; the current link has `validTo: null`. */
  links: LinkHistoryEntry[];
  /** Immutable originals, newest first. Render as text only. */
  versions: {
    id: string;
    syncRunId: string;
    contentHash: string;
    createdAt: string;
    raw: JsonValue;
    provenance: VersionProvenance;
  }[];
  /** Previous offer values, newest first. Staff only. */
  priceHistory: PriceHistoryEntry[];
}

export interface VariantOption {
  id: string;
  key: string;
  attributes: Record<string, unknown>;
  product: {
    key: string;
    name: string;
    line: string;
    brand: string;
    category: string;
  };
}

export interface NormalizationCorrectionInput {
  unitsPerPack?: number;
  packType?: string;
  unitType?: string;
  content?: { amount: string; unit: BaseUnit };
  brandSlug?: string;
  resolves?: NormalizationReason[];
  reason: string;
}

// --- Search (HU-001..HU-006) ----------------------------------------------

export type SearchLevel = 'EXACT' | 'POSSIBLE' | 'ALTERNATIVE';
export type ContactChannelKind =
  'WHATSAPP' | 'EMAIL' | 'PHONE' | 'PRODUCT_PAGE';

export interface SearchFilters {
  /** Brand slug. */
  brand?: string;
  /** Attribute key -> value. */
  attributes?: Record<string, string>;
}

export interface SearchEvidence {
  rule: string;
  matchedFields: {
    field: string;
    publicationValue: string;
    variantValue: string;
  }[];
}

export type DataOrigin = 'SUPPLIER_STORE' | 'PUBLIC_SITE';

export interface SearchOffer {
  publicationId: string;
  /** Registered supplier (comparison groups by it, never by name). */
  supplierId?: string;
  code?: string | null;
  brand?: string | null;
  title: string | null;
  supplierName: string;
  sourceName: string;
  /**
   * Where the data was read from (HU-042): the only source-derived label.
   * Never who the supplier is or whether it pays.
   */
  dataOrigin: DataOrigin;
  /** Null for "sin clasificar" publications. */
  level: SearchLevel | null;
  preselectable: boolean;
  evidence: SearchEvidence | null;
  /** POSSIBLE: attributes the publication does not declare. */
  differences: { key: string; label: string }[];
  price: string | null;
  currency: string | null;
  taxStatus: TaxStatus;
  pricePerUnit: string | null;
  pack: {
    packType: string | null;
    unitsPerPack: number | null;
    unitType: string | null;
    contentPerUnit: { amount: string; unit: string } | null;
  };
  /** No quantity and no free text about stock, on purpose (HU-035). */
  stock: StockView;
  shipping: string | null;
  verifiedAt: string | null;
  /** Price not verified in the last 72 hours or the last sync failed. */
  stale: boolean;
  contact: {
    /** Prefilled text: product name and code only. */
    message: string;
    channels: { kind: ContactChannelKind; href: string }[];
  };
}

export interface ProductAttribute {
  key: string;
  label: string;
  value: string;
}

export interface VariantResult {
  kind: 'VARIANT';
  id: string;
  name: string;
  brand: { slug: string; name: string };
  line: string;
  category: { key: string; name: string };
  attributes: ProductAttribute[];
  offers: SearchOffer[];
}

export interface UnclassifiedResult {
  kind: 'UNCLASSIFIED';
  id: string;
  label: 'sin clasificar';
  title: string | null;
  brand: { slug: string; name: string } | null;
  offers: SearchOffer[];
}

export interface AlternativeResult {
  kind: 'ALTERNATIVE';
  level: 'ALTERNATIVE';
  preselectable: false;
  warningKey: string;
  id: string;
  name: string;
  brand: { slug: string; name: string };
  line: string;
  category: { key: string; name: string };
  attributes: ProductAttribute[];
  alternativeTo: string[];
  offers: SearchOffer[];
}

export interface SearchFacets {
  brands: { slug: string; name: string; count: number }[];
  attributes: {
    key: string;
    label: string;
    values: { value: string; count: number }[];
  }[];
}

export interface SearchQuota {
  limit: number;
  remaining: number;
}

export interface SearchResponse {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  results: (VariantResult | UnclassifiedResult)[];
  alternatives: { warningKey: string; items: AlternativeResult[] };
  facets: SearchFacets;
  coverage: 'complete' | 'partial';
  partialSources: { name: string; supplierName: string }[];
  /** Null for signed-in users. */
  quota: SearchQuota | null;
  historyEntryId: string | null;
}

export interface PendingSearch {
  queryText: string;
  filters: SearchFilters;
  expiresAt: string;
}

export interface HistoryEntry {
  id: string;
  queryText: string;
  filters: SearchFilters;
  resultCount: number;
  createdAt: string;
}

export interface HistoryPage {
  entries: HistoryEntry[];
  page: number;
  pageSize: number;
  total: number;
}

// --- Supplier panel (HU-040, HU-041). Mirrors apps/api/src/suppliers. --------

export type SourceKind = 'SHOPIFY' | 'WOOCOMMERCE' | 'PUBLIC' | 'FILE_IMPORT';
export type SourceStatus =
  'PENDING_VERIFICATION' | 'ACTIVE' | 'PAUSED' | 'SUSPENDED' | 'REVOKED';

export interface SupplierSource {
  id: string;
  name: string;
  kind: SourceKind;
  status: SourceStatus;
  isPrivateIntegration: boolean;
  domain: string | null;
  lastSync: {
    status: 'COMPLETED' | 'FAILED' | 'PARTIAL';
    finishedAt: string | null;
    stopReason: string | null;
    errorCode: string | null;
  } | null;
}

export interface SupplierMember {
  /** Membership id (not the user id). */
  id: string;
  name: string;
  email: string;
  role: SupplierRole;
  joinedAt: string;
}

export type SupplierInvitationStatus =
  'PENDING' | 'REJECTED' | 'REVOKED' | 'EXPIRED' | 'ACCEPTED';

export interface SupplierInvitation {
  id: string;
  email: string;
  role: SupplierRole;
  status: SupplierInvitationStatus;
  expiresAt: string;
  createdAt: string;
}

export interface SubscriptionPeriod {
  id: string;
  startsAt: string;
  endsAt: string;
  paymentReference: string;
  createdAt: string;
}

export interface SupplierOverview {
  supplier: {
    id: string;
    name: string;
    rut: string | null;
    website: string | null;
    platform: SupplierPlatform | null;
  };
  role: SupplierRole;
  subscription: SubscriptionSummary;
  /** Only for the OWNER. */
  members: SupplierMember[] | null;
  sources: SupplierSource[];
  /** Publication counts and the sources whose last sync failed (HU-051). */
  summary: {
    current: number;
    notCurrent: number;
    inReview: number;
    failedSources: { id: string; name: string }[];
  };
}

export interface DisconnectResult {
  source: { id: string; status: 'REVOKED' };
  credentialsDeleted: boolean;
  revocation: { instructionsKey: string; instructions: string };
}

export interface ConnectStarted {
  authorizationUrl: string;
  expiresAt: string;
}

// --- Platform admin (HU-030, HU-039, HU-040). ------------------------------

export interface StaffSupplierRequest extends SupplierRequest {
  requester: { id: string; name: string; email: string };
  /** Who decided (HU-057): null while PENDING. */
  decidedBy: { id: string; name: string } | null;
  decisionNote: string | null;
  supplierId: string | null;
}

export interface StaffSupplier {
  id: string;
  name: string;
  rut: string | null;
  kind: 'ASSOCIATE' | 'EXTERNAL';
  subscription: SubscriptionSummary;
}

export interface SubscriptionHistory {
  subscription: SubscriptionSummary;
  periods: SubscriptionPeriod[];
}

export interface ShopifyAppStatus {
  app:
    | { configured: false }
    | { configured: true; clientId: string; updatedAt: string };
}

export interface StaffSource {
  id: string;
  supplier: { id: string; name: string };
  name: string;
  kind: SourceKind;
  isPrivateIntegration: boolean;
  status: SourceStatus;
  statusReason: string | null;
  statusChangedAt: string | null;
  domain: string | null;
  createdAt: string;
}

export type PermissionBasis = 'WRITTEN_PERMISSION' | 'TERMS_AND_ROBOTS';

export interface SourceRun {
  id: string;
  status: string;
  attempt: number;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  created: number;
  updated: number;
  unchanged: number;
  invalid: number;
  errors: number;
  errorCodes: Record<string, number>;
  errorCode: string | null;
  failureKind: string | null;
  stopReason: string | null;
}

export interface StaffSourceDetail extends StaffSource {
  evidence: {
    id: string;
    basis: PermissionBasis;
    reference: string;
    verifiedAt: string;
    verifiedBy: { id: string; name: string } | null;
  }[];
  evidenceExpiresAt: string | null;
  recentRuns: SourceRun[];
  hasCredential: boolean;
  urlListCount: number | null;
  syncNotBefore: string | null;
}

export interface RegisterSourceInput {
  supplierId: string;
  name: string;
  kind: SourceKind;
  domain: string;
}

// --- Private product lists (HU-016..HU-023). Mirrors apps/api/src/lists. -----

export type ListStatus =
  'UPLOADED' | 'PROCESSING' | 'READY_FOR_REVIEW' | 'FAILED' | 'CONFIRMED';

export type ListFormat =
  'XLSX' | 'CSV' | 'PDF' | 'JPG' | 'PNG' | 'WEBP' | 'TEXT';

export type ListReviewReasonCode =
  | 'MISSING_QUANTITY'
  | 'AMBIGUOUS_QUANTITY'
  | 'UNKNOWN_UNIT'
  | 'AMBIGUOUS_PRESENTATION'
  | 'LOW_OCR_CONFIDENCE'
  | 'NOT_AN_ITEM'
  | 'POSSIBLE_DUPLICATE'
  | 'UNRECOGNIZED_ROW'
  | 'MISSING_DESCRIPTION';

export interface ListFailure {
  code: string;
  message: string;
  /** Support reference code (for example LST-7K2M9QXD). */
  reference: string | null;
}

export interface ListNotice {
  code: string;
  sheet: string;
  reason: string;
  message: string;
}

export interface ListSummaryView {
  id: string;
  name: string;
  status: ListStatus;
  format: ListFormat;
  originalFilename: string | null;
  sizeBytes: number;
  progress: { done: number; total: number; unit: string | null } | null;
  failure: ListFailure | null;
  notices: ListNotice[];
  versionCount: number;
  latestVersion: number | null;
  createdAt: string;
  updatedAt: string;
}

/** A row of "Mis listas": the list plus its item count. */
export interface MyListRow extends ListSummaryView {
  itemCount: number;
}

export interface ItemReasonView {
  code: ListReviewReasonCode;
  /** Plain-language message written by the API. */
  message: string;
  status: 'OPEN' | 'RESOLVED';
  resolution: 'EDITED' | 'CONFIRMED_OK' | null;
  detail: {
    originalText?: string;
    words?: { text: string; confidence: number }[];
    duplicateOfPositions?: number[];
  } | null;
}

export type ItemLocation =
  | {
      type: 'SPREADSHEET';
      sheet: string | null;
      row: number;
      columns: string[];
    }
  | { type: 'LINE'; line: number; page?: number }
  | { type: 'OCR'; page: number };

export interface ItemEvidenceView {
  rawText: string;
  location: ItemLocation;
}

export interface ItemOriginal {
  description: string;
  quantity: string | null;
  unit: string | null;
  brand: string | null;
  code: string | null;
  reasons: ItemReasonView[];
}

export interface ListItemView {
  id: string;
  position: number;
  source: 'EXTRACTED' | 'MANUAL';
  description: string;
  quantity: string | null;
  unit: string | null;
  brand: string | null;
  code: string | null;
  reasons: ItemReasonView[];
  needsReview: boolean;
  /** What the extraction produced; null for items added by hand. */
  original: ItemOriginal | null;
  /** Where the item came from; null for items added by hand. */
  evidence: ItemEvidenceView | null;
  deleted: boolean;
  /** Per-item version, sent back on every change (two-tab protection). */
  version: number;
}

export interface ListWarningView {
  id: string;
  code: string;
  page: number | null;
  message: string;
  resolved: boolean;
}

export interface ListDetail {
  list: ListSummaryView;
  summary: { itemCount: number; needsReviewCount: number; label: string };
  editable: boolean;
  items: ListItemView[];
  warnings: ListWarningView[];
}

export type ItemFieldPatch = {
  description?: string;
  quantity?: string;
  unit?: string | null;
  brand?: string | null;
  code?: string | null;
};

export type ItemProblem =
  'OPEN_REASONS' | 'MISSING_DESCRIPTION' | 'MISSING_QUANTITY';

/** Body of 409 CONFIRMATION_BLOCKED. */
export interface ConfirmationBlockedDetail {
  pendingCount: number;
  items: { id: string; position: number; problems: ItemProblem[] }[];
  warnings: { id: string; code: string; page: number | null }[];
}

/** Body of 409 REPROCESS_CONFIRMATION_REQUIRED. */
export interface ReprocessCounts {
  extractedItems: number;
  editedItems: number;
  manualItems: number;
}

export type VersionSearchStatus =
  'PENDING' | 'RUNNING' | 'DONE' | 'PARTIAL' | 'FAILED';
export type ItemSearchStatus = 'PENDING' | 'DONE' | 'FAILED';

/** The part of the search answer stored with each item (first page). */
export type ItemSearchView = Omit<SearchResponse, 'quota' | 'historyEntryId'>;

export interface ItemSearch {
  outcome: 'RESULTS' | 'NO_RESULTS' | 'NOT_SEARCHABLE';
  total: number;
  query: { text: string; by: 'CODE' | 'DESCRIPTION' } | null;
  view: ItemSearchView | null;
  searchedAt: string;
}

export interface VersionItemView extends ListItemView {
  searchStatus: ItemSearchStatus;
  /** The last search that ran; kept while a refresh is pending. */
  search: ItemSearch | null;
  searchedAt: string | null;
}

export interface ListVersionView {
  number: number;
  itemCount: number;
  confirmedAt: string;
  searchedAt: string | null;
  searchStatus: VersionSearchStatus;
  searchProgress: { total: number; done: number; failed: number };
  /** Support reference when the whole search failed. */
  searchFailureReference: string | null;
  readOnly: true;
  items: VersionItemView[];
}

export interface ListVersionEntry {
  number: number;
  itemCount: number;
  confirmedAt: string;
  searchedAt: string | null;
}

// --- Dual comparison and RFQ drafts (HU-043..HU-050). ------------------------
// Mirrors apps/api/src/comparison and packages/comparison (pure domain).
// Money is an exact decimal string; the web never computes with it.

export type ComparisonStrategy = 'MIN_COST' | 'MIN_SUPPLIERS';
export type ApprovalLevel = 'POSSIBLE' | 'ALTERNATIVE' | 'UNCLASSIFIED';
export type ComparisonOfferStatus =
  'COMPUTED' | 'PRICE_ON_REQUEST' | 'UNIT_NOT_COMPARABLE' | 'OTHER_CURRENCY';
export type NoWinnerReason =
  | 'NOT_SEARCHED'
  | 'CHOOSE_VARIANT'
  | 'NO_RESULTS'
  | 'ONLY_UNAPPROVED'
  | 'PRICE_ON_REQUEST'
  | 'UNIT_NOT_COMPARABLE'
  | 'OTHER_CURRENCY_ONLY';
export type PlanUnassignedReason = NoWinnerReason | 'LEFT_UNASSIGNED';

export interface ComparisonLeftover {
  amount: string;
  unit: string;
}

/** An offer that took part in a run, copied as it was used (HU-050). */
export interface ComparisonOffer {
  publicationId: string;
  supplierId: string;
  supplierName: string;
  sourceName: string;
  title: string | null;
  code: string | null;
  brand: string | null;
  variantId: string | null;
  level: SearchLevel | null;
  price: string | null;
  currency: string | null;
  taxStatus: TaxStatus;
  pack: {
    packType: string | null;
    unitsPerPack: number | null;
    unitType: string | null;
  };
  stock: {
    state: StockView['state'];
    availability: StockView['availability'];
  };
  shipping: string | null;
  verifiedAt: string | null;
  stale: boolean;
  status: ComparisonOfferStatus;
  packs: string | null;
  cost: string | null;
  leftover: ComparisonLeftover | null;
  approved: boolean;
  approvalId: string | null;
}

export interface ComparisonItem {
  itemId: string;
  position: number;
  description: string;
  quantity: string;
  unit: string | null;
  searchState: 'SEARCHED' | 'NOT_SEARCHED';
  variantCount: number;
  variants: { variantId: string; name: string; chosen: boolean }[];
  variantChoice: {
    required: boolean;
    chosen: string[];
    unavailable: { choiceId: string; variantId: string }[];
  };
  offers: ComparisonOffer[];
  nonParticipating: {
    count: number;
    reason: 'NOT_APPROVED';
    notChosenVariant: number;
    byLevel: Record<ApprovalLevel, number>;
    availableToApprove: {
      publicationId: string;
      level: ApprovalLevel;
      title: string | null;
      supplierName: string;
    }[];
  };
  approvalsUnavailable: { approvalId: string; publicationId: string }[];
}

export interface PlanLine {
  itemId: string;
  position: number;
  publicationId: string | null;
  supplierId: string | null;
  supplierName: string | null;
  status: ComparisonOfferStatus | null;
  packs: string | null;
  cost: string | null;
  leftover: ComparisonLeftover | null;
  taxStatus: TaxStatus | null;
  stale: boolean;
  unassignedReason: PlanUnassignedReason | null;
}

export interface SupplierSubtotal {
  supplierId: string;
  supplierName: string;
  itemCount: number;
  pricedItems: number;
  unpricedItems: number;
  /** Sum of the known costs; shipping is never included. */
  subtotal: string;
  shipping: 'TO_CONFIRM_WITH_SUPPLIER';
}

export type PlanWarning =
  | { code: 'INCOMPLETE_TOTAL'; missingItems: number; unpricedItems: number }
  | { code: 'STALE_PRICES'; lines: number }
  | { code: 'MIXED_TAX'; statuses: TaxStatus[] }
  | { code: 'NOT_SEARCHED'; items: number };

export interface ComparisonPlan {
  lines: PlanLine[];
  suppliers: SupplierSubtotal[];
  coverage: { covered: number; total: number };
  supplierCount: number;
  knownTotal: string;
  costedItems: number;
  warnings: PlanWarning[];
}

export interface StrategyOutcome {
  strategy: ComparisonStrategy;
  /** More than 20 candidate suppliers: a heuristic ran (HU-045). */
  approximate: boolean;
  picks: Record<string, string | null>;
  plan: ComparisonPlan;
  versusMinCost: {
    costDifference: string;
    suppliersFewer: number;
    differentCostedItems: boolean;
  } | null;
}

export interface StrategySummary {
  covered: number;
  total: number;
  knownTotal: string;
  supplierCount: number;
  approximate: boolean;
}

export interface RunSummary {
  minCost: StrategySummary;
  minSuppliers: StrategySummary;
}

export type RunWarning =
  | {
      code: 'ITEMS_WITHOUT_SEARCH';
      items: number;
      versionSearchStatus: VersionSearchStatus;
    }
  | { code: 'STALE_PRICES'; offers: number }
  | { code: 'VARIANT_CHOICE_REQUIRED'; items: number }
  | { code: 'VARIANT_CHOICE_UNAVAILABLE'; choices: number };

export interface ComparisonRun {
  id: string;
  listId: string;
  versionNumber: number;
  comparedAt: string;
  versionSearchStatus: VersionSearchStatus;
  currency: 'CLP';
  summary: RunSummary;
  warnings: RunWarning[];
  approvalsUsed: {
    approvalId: string;
    itemId: string;
    publicationId: string;
    level: ApprovalLevel;
    approvedAt: string;
  }[];
  variantChoicesUsed: {
    choiceId: string;
    itemId: string;
    variantId: string;
    variantName: string;
    chosenAt: string;
  }[];
  items: ComparisonItem[];
  strategies: { minCost: StrategyOutcome; minSuppliers: StrategyOutcome };
}

export interface ComparisonHistoryEntry {
  id: string;
  comparedAt: string;
  versionNumber: number;
  summary: RunSummary;
  hasSelection: boolean;
  draftCount: number;
}

export interface SelectionLine extends PlanLine {
  /** Changed by hand: it differs from the starting strategy (HU-047). */
  adjusted: boolean;
  suggestedPublicationId: string | null;
}

export interface ComparisonSelection {
  id: string;
  runId: string;
  startStrategy: ComparisonStrategy;
  /** Sent back on every change (two-tab protection). */
  version: number;
  updatedAt: string;
  lines: SelectionLine[];
  suppliers: SupplierSubtotal[];
  coverage: { covered: number; total: number };
  supplierCount: number;
  knownTotal: string;
  costedItems: number;
  warnings: PlanWarning[];
}

export interface OfferApproval {
  id: string;
  itemId: string;
  publicationId: string;
  level: ApprovalLevel;
  approvedAt: string;
  /** False when the offer is no longer among the stored results. */
  available: boolean;
}

export interface VariantChoiceItem {
  itemId: string;
  position: number;
  description: string;
  choiceRequired: boolean;
  variants: { variantId: string; name: string; chosen: boolean }[];
  choices: {
    id: string;
    itemId: string;
    variantId: string;
    chosenAt: string;
    available: boolean;
  }[];
}

export type DraftOpenChannel = ContactChannelKind;

export interface RfqDraft {
  id: string;
  runId: string;
  supplierId: string;
  supplierName: string;
  itemIds: string[];
  subject: string;
  body: string;
  /** The selection changed after the text was generated (HU-048). */
  selectionChanged: boolean;
  createdAt: string;
  updatedAt: string;
  /** Private to the owner: when each channel was opened (HU-049). */
  opens: {
    channel: ContactChannelKind;
    withoutText: boolean;
    openedAt: string;
  }[];
}

export interface DraftChannelLink {
  channelId: string;
  kind: ContactChannelKind;
  value: string;
  href: string | null;
  hrefWithoutText: string;
  length: number;
  tooLong: boolean;
  carriesText: boolean;
}

export interface DraftChannels {
  draftId: string;
  copyText: { subject: string; body: string };
  whatsapp: DraftChannelLink[];
  email: DraftChannelLink[];
  others: DraftChannelLink[];
  mustChoose: { WHATSAPP: boolean; EMAIL: boolean };
}

export interface DraftLink {
  href: string;
  kind: ContactChannelKind;
  tooLong: boolean;
  draft: RfqDraft;
}

// --- Own catalog, integrations, analytics and audit (HU-053..HU-059). --------

export type PublicationState = 'CURRENT' | 'NOT_CURRENT' | 'IN_REVIEW';
export type PublicationClassification = 'LINKED' | 'UNCLASSIFIED' | 'IN_REVIEW';
export type TaxStatus = 'INCLUDED' | 'EXCLUDED' | 'UNKNOWN';

export interface CatalogItem {
  id: string;
  title: string | null;
  code: string | null;
  brand: string | null;
  /** As the source declares it; null means "Precio por consultar". */
  price: string | null;
  currency: string | null;
  taxStatus: TaxStatus;
  stock: {
    state: string;
    quantity: string | null;
    reported: string | null;
  };
  source: { id: string; name: string };
  lastVerifiedAt: string | null;
  state: PublicationState;
  classification: PublicationClassification;
  notes: {
    price: string | null;
    stock: string | null;
    classification: string | null;
  };
}

export interface Paginated {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export interface CatalogPage extends Paginated {
  items: CatalogItem[];
}

export interface CatalogQuery {
  page: number;
  state?: PublicationState;
  sourceId?: string;
  q?: string;
}

export interface SyncErrors {
  source: { id: string; name: string; kind: SourceKind };
  lastSync: {
    runId: string;
    status: 'COMPLETED' | 'FAILED' | 'PARTIAL';
    startedAt: string;
    finishedAt: string | null;
    durationMs: number | null;
    errorCode: string | null;
    errorCodes: Record<string, number>;
    errorCount: number;
    stopReason: string | null;
  } | null;
  items: { ref: string; code: string }[];
  itemsListed: number;
}

export type IntegrationHealth =
  'REQUIRES_RECONNECT' | 'SUSPENDED' | 'ERROR' | 'DELAYED' | 'HEALTHY';

export interface IntegrationDetail {
  id: string;
  platform: 'SHOPIFY' | 'WOOCOMMERCE';
  name: string;
  shopDomain: string | null;
  status: SourceStatus;
  health: IntegrationHealth;
  /** Scope names only: never a token or a key. */
  grantedScopes: string[];
  lastSuccessfulSyncAt: string | null;
  lastAttemptAt: string | null;
  nextScheduledSyncAt: string | null;
  lastWebhookAt: string | null;
  credentialsSavedAt: string | null;
}

export interface SyncNowResult {
  outcome: 'QUEUED' | 'ALREADY_RUNNING' | 'ALREADY_QUEUED';
  runId?: string;
  requestId?: string;
  at: string;
}

export type WeekFigure =
  | { weekStart: string; status: 'OK'; appearances: number }
  | { weekStart: string; status: 'BELOW_THRESHOLD' }
  | { weekStart: string; status: 'INCOMPLETE' };

export interface SupplierAnalytics {
  /** The last 12 closed weeks, oldest first. */
  weeks: string[];
  openWeek: { weekStart: string; status: 'IN_PROGRESS' };
  total: WeekFigure[];
  publications: {
    publicationId: string;
    title: string | null;
    code: string | null;
    weeks: WeekFigure[];
  }[];
}

export type AuditActor =
  | { kind: 'STAFF'; label: string }
  | { kind: 'SYSTEM' }
  | { kind: 'MEMBER'; name: string };

export interface AuditEvent {
  id: string;
  at: string;
  action: string;
  result: string;
  target: { type: string; id: string | null };
  /** Supplier audit: a kind. Platform audit: the person, or null. */
  actor: AuditActor | { id: string; name: string } | null;
  metadata: Record<string, unknown>;
}

export interface AuditPage extends Paginated {
  events: AuditEvent[];
}

export interface AuditQuery {
  page: number;
  from?: string;
  to?: string;
  action?: string;
  targetType?: string;
  targetId?: string;
}
