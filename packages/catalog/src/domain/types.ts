// Domain vocabulary. These string unions mirror the Prisma enums so the domain
// and application layers stay independent of the persistence client.

export type JsonValue =
  string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

export type SupplierStatus = 'ACTIVE' | 'SUSPENDED';
export type SourceStatus =
  'PENDING_VERIFICATION' | 'ACTIVE' | 'PAUSED' | 'SUSPENDED' | 'REVOKED';
export type SourceKind = 'SHOPIFY' | 'WOOCOMMERCE' | 'PUBLIC' | 'FILE_IMPORT';
export type SyncRunStatus = 'RUNNING' | 'COMPLETED' | 'FAILED' | 'PARTIAL';
/**
 * FULL reads the whole source; PRODUCT refreshes one product after a webhook;
 * INCREMENTAL reads only what changed since the last successful run (a store
 * without webhooks). Only FULL runs may declare publications missing.
 */
export type SyncRunScope = 'FULL' | 'PRODUCT' | 'INCREMENTAL';
export type PublicationStatus =
  'ACTIVE' | 'MISSING_AT_SOURCE' | 'NOT_CURRENT' | 'INVALID';
export type BaseUnit = 'G' | 'ML' | 'MM' | 'UNIT';
export type BrandMatch = 'NORMALIZED' | 'UNNORMALIZED';
export type NeedsReviewReason =
  'UNKNOWN_PACK_SIZE' | 'AMBIGUOUS_PRESENTATION' | 'AMBIGUOUS_PRICE';
export type MatchLevel = 'EXACT' | 'POSSIBLE';
export type LinkOrigin = 'AUTO' | 'MANUAL';
/** Reasons raised by automatic matching (HU-027). */
export type MatchReviewReason = 'IDENTIFIER_CONFLICT' | 'TIE';
/** Every reason a publication can appear in the review queue (HU-029). */
export type ReviewReason =
  NeedsReviewReason | MatchReviewReason | 'USER_REPORTED';
export type TaxStatus = 'INCLUDED' | 'EXCLUDED' | 'UNKNOWN';
/** Availability as the source declares it (HU-035 derives the presentation). */
export type StockState = 'IN_STOCK' | 'OUT_OF_STOCK' | 'BACKORDER' | 'UNKNOWN';
export type PermissionBasis = 'WRITTEN_PERMISSION' | 'TERMS_AND_ROBOTS';

/**
 * One publication as delivered by a feed. The structured fields are what the
 * connector could read from the source; `raw` is the original content exactly
 * as it arrived and is the only thing stored as the immutable original.
 */
export interface FeedItem {
  externalId: string | null;
  sku: string | null;
  url: string | null;
  title: string | null;
  brand: string | null;
  /** Price per pack as declared. Strings must be machine decimals ("12990.50"). */
  price: string | number | null;
  currency: string | null;
  /** Tax situation exactly as declared by the source. */
  taxStatus: TaxStatus;
  stock: string | number | boolean | null;
  /** Shipping as declared, or null when the source does not declare any. */
  shipping: string | null;
  /** Barcode (GTIN/EAN) as declared by the source, when it declares one. */
  gtin?: string | null;
  /** Manufacturer part code as declared by the source. */
  manufacturerCode?: string | null;
  /**
   * Explicit availability and quantity, when the connector reads them
   * separately (Shopify, WooCommerce). They take precedence over `stock`.
   */
  stockAvailability?: 'IN_STOCK' | 'OUT_OF_STOCK' | 'BACKORDER' | null;
  stockQuantity?: string | number | null;
  /** The source tracks inventory for this item (its quantity is verifiable). */
  inventoryTracked?: boolean;
  /** Where and how the item was obtained (HU-037); set by the mapping step. */
  provenance?: ItemProvenance;
  raw: JsonValue;
}

/** Technical origin of an original (HU-037). Never carries credentials. */
export interface ItemProvenance {
  /** Endpoint or URL queried, without credentials or query secrets. */
  endpoint: string | null;
  apiVersion: string | null;
  fetchedAt: Date;
  mapperVersion: string;
}

export interface SourceInfo {
  id: string;
  kind: SourceKind;
  name: string;
  isPrivateIntegration: boolean;
  supplierId: string;
  supplierStatus: SupplierStatus;
  /** Lifecycle state (HU-030). */
  status: SourceStatus;
  /** Normalized https host, when the source has one. */
  domain: string | null;
}
