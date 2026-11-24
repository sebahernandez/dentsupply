import type {
  Normalization,
  NormalizationOverride,
} from '../domain/normalizer.js';
import type { OfferValues } from '../domain/offer.js';
import type { BrandEntry } from '../domain/brand-dictionary.js';
import type {
  FeedItem,
  JsonValue,
  PublicationStatus,
  SourceInfo,
  SourceStatus,
  SyncRunStatus,
} from '../domain/types.js';

// ---- Feed port ---------------------------------------------------------

/** A stream of raw items for one sync run. */
export interface FeedStream {
  /** Yields the items in batches. Throwing aborts the run as FAILED. */
  batches(): AsyncIterable<FeedItem[]>;
  /**
   * Whether the feed delivered the WHOLE source. Read after `batches()` has
   * been fully consumed. Only a complete run may mark publications missing.
   */
  readonly complete: boolean;
}

/** Port implemented by every connector (file import now, Shopify later). */
export interface PublicationFeed {
  open(source: SourceInfo): Promise<FeedStream>;
}

// ---- Persistence port --------------------------------------------------

export interface StoredOffer {
  id: string;
  values: OfferValues;
  verifiedAt: Date;
  /** When the current price/stock/tax values started to apply. */
  validFrom: Date;
}

export interface StoredPublication {
  id: string;
  status: PublicationStatus;
  invalidReason: string | null;
  contentHash: string;
  normalizerVersion: string;
  title: string | null;
  brandRaw: string | null;
  normalization: Normalization;
  override: NormalizationOverride;
  offer: StoredOffer | null;
}

export interface PublicationFields {
  status: PublicationStatus;
  invalidReason: string | null;
  sku: string | null;
  url: string | null;
  title: string | null;
  brandRaw: string | null;
  /** Strong identifiers as declared (normalized only when matching). */
  gtin: string | null;
  manufacturerCode: string | null;
  contentHash: string;
  lastSeenAt: Date;
  lastSeenRunId: string;
}

export interface NewPublication extends PublicationFields {
  /** First import date (the run's clock, not the database's). */
  firstImportedAt: Date;
  supplierId: string;
  sourceId: string;
  externalId: string;
  normalization: Normalization;
}

export interface PublicationPatch extends PublicationFields {
  /** Present only when normalization must be recomputed. */
  normalization?: Normalization;
}

export interface RunCounts {
  itemsSeen: number;
  created: number;
  updated: number;
  unchanged: number;
  invalid: number;
  versions: number;
  missing: number;
}

export interface RunFinish {
  status: Exclude<SyncRunStatus, 'RUNNING'>;
  complete: boolean;
  finishedAt: Date;
  counts: RunCounts;
  errorCode: string | null;
}

export interface OfferHistoryEntry {
  offerId: string;
  syncRunId: string;
  values: OfferValues;
  validFrom: Date;
  validTo: Date;
}

/** Operations that can run inside a transaction (or outside, one by one). */
export interface CatalogRepository {
  getSource(sourceId: string): Promise<SourceInfo | null>;
  listBrands(): Promise<BrandEntry[]>;

  /** Creates a RUNNING run and fails any stale RUNNING run of the source. */
  startRun(sourceId: string, startedAt: Date): Promise<{ id: string }>;
  finishRun(runId: string, finish: RunFinish): Promise<void>;

  /**
   * Current supplier status, locking the supplier row against a concurrent
   * suspension for the rest of the transaction.
   */
  lockSupplierStatus(
    supplierId: string,
  ): Promise<SourceInfo['supplierStatus'] | null>;

  /** Lifecycle state of the source (HU-030). */
  getSourceStatus(sourceId: string): Promise<SourceStatus | null>;

  findPublications(
    sourceId: string,
    externalIds: string[],
  ): Promise<Map<string, StoredPublication>>;
  createPublication(data: NewPublication): Promise<StoredPublication>;
  updatePublication(
    id: string,
    patch: PublicationPatch,
  ): Promise<StoredPublication>;
  appendVersion(data: {
    publicationId: string;
    syncRunId: string;
    contentHash: string;
    raw: JsonValue;
  }): Promise<void>;

  createOffer(
    publicationId: string,
    values: OfferValues,
    at: Date,
  ): Promise<StoredOffer>;
  updateOffer(
    offerId: string,
    values: OfferValues,
    change: { verifiedAt: Date; validFrom?: Date },
  ): Promise<StoredOffer>;
  appendOfferHistory(entry: OfferHistoryEntry): Promise<void>;

  /**
   * Marks ACTIVE (and, for an active supplier, NOT_CURRENT) publications of
   * the source not seen in `runId` as MISSING_AT_SOURCE. Returns the count.
   */
  markMissingAtSource(sourceId: string, runId: string): Promise<number>;

  /**
   * Supplier suspension: the supplier becomes SUSPENDED, its ACTIVE private
   * integrations SUSPENDED, and the publications of its private integrations
   * NOT_CURRENT. Returns how many publications became NOT_CURRENT.
   */
  suspendSupplier(supplierId: string): Promise<number | null>;

  /**
   * Lifts a suspension: the supplier becomes ACTIVE again and its SUSPENDED
   * private integrations ACTIVE. Publications stay NOT_CURRENT until a full
   * reconciliation sees them again. Returns the reactivated source ids, or
   * null when the supplier does not exist.
   */
  reactivateSupplier(supplierId: string): Promise<string[] | null>;

  /**
   * Disconnects a private integration (HU-041): its credentials are deleted,
   * the source becomes REVOKED and its publications NOT_CURRENT. Returns
   * false when the source does not exist.
   */
  revokeSource(sourceId: string): Promise<boolean>;

  /** Renormalization support (never touches versions or overrides). */
  listPublicationsAfter(
    cursor: string | null,
    limit: number,
    sourceId?: string,
  ): Promise<StoredPublication[]>;
  updateNormalization(id: string, normalization: Normalization): Promise<void>;
}

export interface CatalogStore extends CatalogRepository {
  /** Runs `fn` atomically. */
  transaction<T>(fn: (repo: CatalogRepository) => Promise<T>): Promise<T>;
  /**
   * Serializes work per source: a second caller for the same source waits
   * until the first one finishes (or its connection dies).
   */
  withSourceLock<T>(sourceId: string, fn: () => Promise<T>): Promise<T>;
}

// ---- Cross-cutting ports -----------------------------------------------

export interface AuditEvent {
  /** The staff user who acted; omitted for system and server-operator events. */
  actorUserId?: string;
  action: string;
  result: string;
  targetType?: string;
  targetId?: string;
  /** Never raw content, secrets or URLs. */
  metadata?: Record<string, unknown>;
}

export interface AuditLog {
  record(event: AuditEvent): Promise<void>;
}

export interface Clock {
  now(): Date;
}

export interface LoggerPort {
  info(obj: Record<string, unknown>, message: string): void;
  error(obj: Record<string, unknown>, message: string): void;
}

export const noopLogger: LoggerPort = { info() {}, error() {} };
export const systemClock: Clock = { now: () => new Date() };
