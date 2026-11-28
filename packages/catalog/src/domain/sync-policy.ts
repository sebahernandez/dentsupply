import type { PermissionBasis, SourceKind, SourceStatus } from './types.js';

/** Sync policy constants of HU-030. */
export const PRIVATE_RECONCILIATION_EVERY_HOURS = 24;
export const PUBLIC_MIN_INTERVAL_HOURS = 24;
export const PUBLIC_MIN_REQUEST_INTERVAL_MS = 1000;
/**
 * A public site that answered with an access control may ask us to wait (its
 * Retry-After). It is honoured up to this long; a longer ask is capped so one
 * header cannot silence a source for months (the staff can still pause it).
 */
export const PUBLIC_RETRY_AFTER_CAP_MS = 7 * 24 * 3_600_000;
/** Consecutive runs stopped by access controls that pause a source (HU-033). */
export const ACCESS_BLOCKS_BEFORE_PAUSE = 2;
/** The terms-of-use evidence of a public source is re-verified every 90 days. */
export const EVIDENCE_MAX_AGE_DAYS = 90;
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** Sync policy stored with each source (HU-030). */
export interface SyncPolicy {
  mode: 'PRIVATE' | 'PUBLIC' | 'MANUAL';
  /** Private integrations: webhooks warn about changes (data is read by API). */
  webhooks?: boolean;
  /** Private integrations: a full reconciliation at least this often. */
  fullReconciliationEveryHours?: number;
  /** WooCommerce has no webhooks in the pilot: an incremental sync instead. */
  incrementalEveryMinutes?: number;
  /** Public sources: at most one sync per this many hours. */
  minIntervalHours?: number;
  /** Public sources: at most this many requests per second (or Crawl-delay). */
  requestsPerSecond?: number;
  /** Public sources: the paths robots.txt must allow (HU-030). */
  productPaths?: string[];
}

export const DEFAULT_PRODUCT_PATHS = ['/'];

/** The sync policy a newly registered source gets from its kind. */
export function defaultSyncPolicy(
  kind: SourceKind,
  productPaths: string[] = DEFAULT_PRODUCT_PATHS,
): SyncPolicy {
  switch (kind) {
    case 'SHOPIFY':
      return {
        mode: 'PRIVATE',
        webhooks: true,
        fullReconciliationEveryHours: PRIVATE_RECONCILIATION_EVERY_HOURS,
      };
    case 'WOOCOMMERCE':
      // HU-032: no webhooks in the pilot; hourly incremental plus a daily
      // full reconciliation that also detects deletions.
      return {
        mode: 'PRIVATE',
        webhooks: false,
        incrementalEveryMinutes: 60,
        fullReconciliationEveryHours: PRIVATE_RECONCILIATION_EVERY_HOURS,
      };
    case 'PUBLIC':
      return {
        mode: 'PUBLIC',
        minIntervalHours: PUBLIC_MIN_INTERVAL_HOURS,
        requestsPerSecond: 1,
        productPaths,
      };
    case 'FILE_IMPORT':
      return { mode: 'MANUAL' };
  }
}

/** Reads a stored policy leniently (older rows store `{}`). */
export function readSyncPolicy(raw: unknown): SyncPolicy {
  const value = (raw ?? {}) as Partial<SyncPolicy>;
  const mode =
    value.mode === 'PRIVATE' || value.mode === 'PUBLIC' ? value.mode : 'MANUAL';
  return { ...value, mode };
}

/** Status a source starts in (HU-030). */
export function initialSourceStatus(
  kind: SourceKind,
  supplierStatus: 'ACTIVE' | 'SUSPENDED',
): SourceStatus {
  // A public source never syncs before a person verifies its permission.
  if (kind === 'PUBLIC') return 'PENDING_VERIFICATION';
  // A private integration of a suspended supplier starts suspended, exactly
  // as the subscription sweep would leave it.
  if (kind !== 'FILE_IMPORT' && supplierStatus === 'SUSPENDED') {
    return 'SUSPENDED';
  }
  return 'ACTIVE';
}

export interface EvidenceView {
  basis: PermissionBasis;
  verifiedAt: Date;
}

/** When the evidence must be verified again; null when it never expires. */
export function evidenceExpiresAt(evidence: EvidenceView): Date | null {
  return evidence.basis === 'TERMS_AND_ROBOTS'
    ? new Date(evidence.verifiedAt.getTime() + EVIDENCE_MAX_AGE_DAYS * DAY_MS)
    : null;
}

/** True when the evidence was verified more than 90 days ago (terms + robots). */
export function isEvidenceExpired(evidence: EvidenceView, now: Date): boolean {
  const expires = evidenceExpiresAt(evidence);
  return expires !== null && now.getTime() > expires.getTime();
}

/** Why a sync may not run now; null when it may. */
export type SkipReason =
  | 'SOURCE_PENDING_VERIFICATION'
  | 'SOURCE_PAUSED'
  | 'SOURCE_SUSPENDED'
  | 'SOURCE_REVOKED'
  | 'NO_EVIDENCE'
  | 'EVIDENCE_EXPIRED'
  | 'MIN_INTERVAL'
  | 'RETRY_AFTER'
  | 'ROBOTS_DISALLOWED'
  | 'NO_CONNECTOR';

export interface GateInput {
  kind: SourceKind;
  status: SourceStatus;
  /** The latest permission evidence (public sources). */
  evidence: EvidenceView | null;
  /** When the most recent run of the source started, if any. */
  lastRunStartedAt: Date | null;
  /** Retries of one execution are not a new execution. */
  attempt: number;
  /** The site's Retry-After of its last access control, when still pending. */
  notBefore?: Date | null;
  now: Date;
}

export type GateDecision =
  | { run: true }
  | {
      run: false;
      reason: SkipReason;
      /** The source must also change state (re-verification, HU-030). */
      transitionTo?: { status: 'PENDING_VERIFICATION'; reason: string };
    };

/**
 * Pure gate of a sync (HU-030): whether it may run now, before any network
 * call. The robots.txt check needs the network and is applied afterwards.
 */
export function evaluateSyncGate(input: GateInput): GateDecision {
  switch (input.status) {
    case 'PENDING_VERIFICATION':
      return { run: false, reason: 'SOURCE_PENDING_VERIFICATION' };
    case 'PAUSED':
      return { run: false, reason: 'SOURCE_PAUSED' };
    case 'SUSPENDED':
      return { run: false, reason: 'SOURCE_SUSPENDED' };
    case 'REVOKED':
      return { run: false, reason: 'SOURCE_REVOKED' };
    case 'ACTIVE':
      break;
  }
  if (input.kind !== 'PUBLIC') return { run: true };

  if (!input.evidence) {
    return {
      run: false,
      reason: 'NO_EVIDENCE',
      transitionTo: {
        status: 'PENDING_VERIFICATION',
        reason: 'NO_EVIDENCE',
      },
    };
  }
  if (isEvidenceExpired(input.evidence, input.now)) {
    return {
      run: false,
      reason: 'EVIDENCE_EXPIRED',
      transitionTo: {
        status: 'PENDING_VERIFICATION',
        reason: 'EVIDENCE_EXPIRED',
      },
    };
  }
  if (input.notBefore && input.now.getTime() < input.notBefore.getTime()) {
    return { run: false, reason: 'RETRY_AFTER' };
  }
  if (
    input.attempt <= 1 &&
    input.lastRunStartedAt !== null &&
    input.now.getTime() - input.lastRunStartedAt.getTime() <
      PUBLIC_MIN_INTERVAL_HOURS * HOUR_MS
  ) {
    return { run: false, reason: 'MIN_INTERVAL' };
  }
  return { run: true };
}

/**
 * Minimum spacing between two requests to a public site: 1 s, or the
 * robots.txt Crawl-delay when it is larger (HU-030).
 */
export function publicRequestIntervalMs(crawlDelayMs: number | null): number {
  return Math.max(PUBLIC_MIN_REQUEST_INTERVAL_MS, crawlDelayMs ?? 0);
}

/** Whether a source is due for its next scheduled sync (HU-030). */
export function isSyncDue(
  policy: SyncPolicy,
  lastRunStartedAt: Date | null,
  now: Date,
): boolean {
  const everyHours =
    policy.mode === 'PRIVATE'
      ? (policy.fullReconciliationEveryHours ??
        PRIVATE_RECONCILIATION_EVERY_HOURS)
      : policy.mode === 'PUBLIC'
        ? (policy.minIntervalHours ?? PUBLIC_MIN_INTERVAL_HOURS)
        : null;
  if (everyHours === null) return false;
  if (lastRunStartedAt === null) return true;
  return now.getTime() - lastRunStartedAt.getTime() >= everyHours * HOUR_MS;
}

/**
 * When a public source may be requested again after an access control: the
 * Retry-After of the site counted from the start of the run, capped. Null when
 * the site gave none (the normal 24 hour spacing applies).
 */
export function accessBlockNotBefore(
  startedAt: Date,
  retryAfterMs: number | null,
): Date | null {
  if (retryAfterMs === null || retryAfterMs <= 0) return null;
  return new Date(
    startedAt.getTime() + Math.min(retryAfterMs, PUBLIC_RETRY_AFTER_CAP_MS),
  );
}
