import type {
  Normalization,
  NormalizationOverride,
} from '../domain/normalizer.js';
import type { OfferValues } from '../domain/offer.js';
import type { BrandEntry } from '../domain/brand-dictionary.js';
import type { RawRecord } from '../domain/mapper.js';
import type { ClassifiedFailure } from '../domain/sync-errors.js';
import type {
  FeedItem,
  ItemProvenance,
  JsonValue,
  PublicationStatus,
  SourceInfo,
  SourceKind,
  SourceStatus,
  SyncRunScope,
  SyncRunStatus,
} from '../domain/types.js';

// ---- Feed port ---------------------------------------------------------

/**
 * What a feed could not deliver (HU-036), read after `batches()` has been
 * consumed. Codes only: never content, credentials or messages.
 */
export interface FeedReport {
  /** Items that could not be read or mapped; the run continues. */
  itemErrors: {
    code: string;
    /** External id or URL of the item. */ ref?: string;
  }[];
  /** Pages of the source that could not be read completely: run PARTIAL. */
  unreadablePages: number;
  /**
   * The feed stopped ON PURPOSE because the site answered with an access
   * control (HU-033): the run ends PARTIAL, nothing is declared missing and
   * the retry-after is recorded. Never retried, never worked around.
   */
  stop?: FeedStop | null;
  /** Counters of the run for the staff (never content). */
  details?: Record<string, number | boolean> | undefined;
}

export interface FeedStop {
  /** Short code, for example `ACCESS_HTTP_403` or `ACCESS_CHALLENGE`. */
  code: string;
  /** The site's Retry-After, in ms, when it gave one. */
  retryAfterMs: number | null;
}

/** A stream of items for one sync run. */
export interface FeedStream {
  /** Yields the items in batches. Throwing aborts the run as FAILED. */
  batches(): AsyncIterable<FeedItem[]>;
  /**
   * Whether the feed delivered the WHOLE source. Read after `batches()` has
   * been fully consumed. Only a complete run may mark publications missing.
   */
  readonly complete: boolean;
  /** Item errors and unreadable pages; absent when the feed has none. */
  report?(): FeedReport;
}

/** Port implemented by every connector (file import now, Shopify later). */
export interface PublicationFeed {
  open(source: SourceInfo): Promise<FeedStream>;
}

/** Originals of a source, before any mapping (HU-037). */
export interface RawFeedStream {
  batches(): AsyncIterable<RawRecord[]>;
  readonly complete: boolean;
  report?(): FeedReport;
}

/** What a connector implements: fetch originals; the mapper derives items. */
export interface RawFeed {
  open(source: SourceInfo): Promise<RawFeedStream>;
}

/** Robots policy of a public source (HU-030); implemented by @dentsupply/egress. */
export interface RobotsDecisionView {
  allowed: boolean;
  crawlDelayMs: number | null;
  reason: string;
  blockedPaths: string[];
}
export interface RobotsPolicyPort {
  /** Throws a transient error when robots.txt cannot be read right now. */
  check(input: {
    domain: string;
    productPaths: string[];
  }): Promise<RobotsDecisionView>;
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
  sourceId: string;
  lastSeenAt: Date;
  mapperVersion: string | null;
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
  /** Version of the mapper that derived these fields (HU-037). */
  mapperVersion: string | null;
}

export interface NewPublication extends PublicationFields {
  /** First import date (the run's clock, not the database's). */
  firstImportedAt: Date;
  supplierId: string;
  sourceId: string;
  externalId: string;
  normalization: Normalization;
}

/** What a remap re-derives from the latest original (HU-037). */
export interface RemapPatch {
  status: PublicationStatus;
  invalidReason: string | null;
  sku: string | null;
  url: string | null;
  title: string | null;
  brandRaw: string | null;
  gtin: string | null;
  manufacturerCode: string | null;
  mapperVersion: string;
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
  durationMs: number;
  /** Items that could not be processed, and their codes with counts. */
  errors: number;
  errorCodes: Record<string, number>;
  /** A bounded sample of the failed items (HU-053): reference and code. */
  itemErrors?: { ref: string; code: string }[];
  failureKind: ClassifiedFailure['kind'] | null;
  /** Code of the access control that stopped a public run on purpose. */
  stopReason?: string | null;
  /** Counters of the run (public indexing). */
  details?: Record<string, number | boolean> | null;
}

export interface OfferHistoryEntry {
  offerId: string;
  /** Null for a change made by a remap, which is not part of any run. */
  syncRunId: string | null;
  values: OfferValues;
  validFrom: Date;
  validTo: Date;
}

/** Operations that can run inside a transaction (or outside, one by one). */
export interface CatalogRepository {
  getSource(sourceId: string): Promise<SourceInfo | null>;
  listBrands(): Promise<BrandEntry[]>;

  /** Creates a RUNNING run and fails any stale RUNNING run of the source. */
  startRun(
    sourceId: string,
    startedAt: Date,
    attempt?: number,
    scope?: SyncRunScope,
  ): Promise<{ id: string }>;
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
    sourceKind: SourceKind;
    provenance: ItemProvenance | null;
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

  /**
   * Remap support (HU-037): the newest stored original of a publication, and
   * the update of the fields derived from it. Never touches versions, the
   * content hash, the sighting data, manual overrides or links.
   */
  getLatestOriginal(publicationId: string): Promise<JsonValue | undefined>;
  remapPublication(id: string, patch: RemapPatch): Promise<void>;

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
