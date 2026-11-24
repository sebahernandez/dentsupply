import type { SourceKind } from './types.js';

/**
 * Error taxonomy of a sync (HU-036). Only TRANSIENT failures are retried;
 * PERMANENT ones change what the source is allowed to do; UNKNOWN ones (bugs,
 * unexpected errors) are not retried blindly.
 */
export type FailureKind = 'TRANSIENT' | 'PERMANENT' | 'UNKNOWN';

/**
 * What a permanent failure means for the source:
 *  - AUTH_REJECTED: credentials revoked or rejected (401/403);
 *  - STORE_GONE: the store does not exist any more (404/410);
 *  - PERMISSION_WITHDRAWN: a public source stopped allowing the indexing;
 *  - OTHER: permanent but it says nothing about the source (bad request).
 */
export type PermanentReason =
  'AUTH_REJECTED' | 'STORE_GONE' | 'PERMISSION_WITHDRAWN' | 'OTHER';

/** Maximum number of attempts of one sync execution (HU-036). */
export const MAX_SYNC_ATTEMPTS = 5;

/** Backoff: 30 s doubling, capped at 30 minutes, with random variation. */
export const BACKOFF_BASE_MS = 30_000;
export const BACKOFF_CAP_MS = 30 * 60_000;
/** A Retry-After longer than this is not honoured as a retry (it is capped). */
export const RETRY_AFTER_CAP_MS = 24 * 3_600_000;

export interface ClassifiedFailure {
  /** Short code stored in the run (never a message or content). */
  code: string;
  kind: FailureKind;
  reason: PermanentReason | null;
  /** The server's Retry-After, in ms, when it gave one (429/503). */
  retryAfterMs: number | null;
  httpStatus: number | null;
}

/** An error already classified by the connector that raised it. */
export class SyncError extends Error {
  readonly code: string;
  readonly kind: FailureKind;
  readonly reason: PermanentReason | null;
  readonly retryAfterMs: number | null;
  readonly httpStatus: number | null;

  constructor(
    code: string,
    kind: FailureKind,
    options: {
      reason?: PermanentReason | null;
      retryAfterMs?: number | null;
      httpStatus?: number | null;
    } = {},
  ) {
    super(code);
    this.name = 'SyncError';
    this.code = code;
    this.kind = kind;
    this.reason = options.reason ?? (kind === 'PERMANENT' ? 'OTHER' : null);
    this.retryAfterMs = options.retryAfterMs ?? null;
    this.httpStatus = options.httpStatus ?? null;
  }

  toFailure(): ClassifiedFailure {
    return {
      code: this.code,
      kind: this.kind,
      reason: this.reason,
      retryAfterMs: this.retryAfterMs,
      httpStatus: this.httpStatus,
    };
  }
}

/**
 * Classifies an HTTP status of a connector request. Returns null for success.
 *  - 429 and 5xx, 408: transient (429/503 honour Retry-After);
 *  - 401/403: the credentials or the permission were withdrawn;
 *  - 404/410: the store is gone;
 *  - any other 4xx: permanent but it does not say anything about the source.
 */
export function classifyHttpStatus(
  status: number,
  retryAfterMs: number | null = null,
): SyncError | null {
  if (status >= 200 && status < 400) return null;
  const options = { httpStatus: status, retryAfterMs };
  if (status === 429 || status === 408 || status >= 500) {
    return new SyncError(`HTTP_${status}`, 'TRANSIENT', options);
  }
  if (status === 401 || status === 403) {
    return new SyncError(`HTTP_${status}`, 'PERMANENT', {
      ...options,
      reason: 'AUTH_REJECTED',
    });
  }
  if (status === 404 || status === 410) {
    return new SyncError(`HTTP_${status}`, 'PERMANENT', {
      ...options,
      reason: 'STORE_GONE',
    });
  }
  return new SyncError(`HTTP_${status}`, 'PERMANENT', {
    ...options,
    reason: 'OTHER',
  });
}

/** Node and undici network error codes that are worth retrying. */
const TRANSIENT_NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'ETIMEDOUT',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
  'UND_ERR_CLOSED',
]);
/** Prisma errors that mean "the database could not be reached right now". */
const TRANSIENT_DATABASE_CODES = new Set([
  'P1001',
  'P1002',
  'P1008',
  'P1017',
  'P2024',
  'P2034',
]);

const codeOf = (error: unknown): string | null => {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' ? code : null;
};

/**
 * Classifies anything thrown while syncing. The egress client (SSRF guard) and
 * the robots policy are recognized by name so the domain does not depend on
 * them; their `transient` flag decides the kind.
 */
export function classifyError(error: unknown): ClassifiedFailure {
  if (error instanceof SyncError) return error.toFailure();
  const name = error instanceof Error ? error.name : 'UnknownError';
  const code = codeOf(error);

  if (name === 'EgressError') {
    const transient = (error as { transient?: unknown }).transient === true;
    return {
      code: `EGRESS_${code ?? 'ERROR'}`,
      kind: transient ? 'TRANSIENT' : 'PERMANENT',
      reason: transient ? null : 'OTHER',
      retryAfterMs: null,
      httpStatus: null,
    };
  }
  if (name === 'RobotsUnavailableError') {
    return {
      code: 'ROBOTS_UNAVAILABLE',
      kind: 'TRANSIENT',
      reason: null,
      retryAfterMs: null,
      httpStatus: null,
    };
  }
  if (name === 'AbortError' || name === 'TimeoutError') {
    return transient('TIMEOUT');
  }
  if (code !== null && TRANSIENT_NETWORK_CODES.has(code)) {
    return transient(`NETWORK_${code}`);
  }
  if (code !== null && TRANSIENT_DATABASE_CODES.has(code)) {
    return transient('DATABASE_UNAVAILABLE');
  }
  return {
    code: name,
    kind: 'UNKNOWN',
    reason: null,
    retryAfterMs: null,
    httpStatus: null,
  };
}

function transient(code: string): ClassifiedFailure {
  return {
    code,
    kind: 'TRANSIENT',
    reason: null,
    retryAfterMs: null,
    httpStatus: null,
  };
}

/** Whether another attempt must be scheduled after `attempt` failed. */
export function shouldRetry(
  failure: ClassifiedFailure,
  attempt: number,
  maxAttempts: number = MAX_SYNC_ATTEMPTS,
): boolean {
  return failure.kind === 'TRANSIENT' && attempt < maxAttempts;
}

/**
 * Wait before the next attempt. `attempt` is the number of attempts already
 * made (1 after the first failure). Exponential (30 s, 60 s, 2 min, 4 min)
 * with random variation between 50% and 100% of the step; a server's
 * Retry-After is a floor, never undercut: the wait is exactly what it asked
 * plus up to 10% of random spread.
 */
export function backoffDelayMs(
  attempt: number,
  failure: Pick<ClassifiedFailure, 'retryAfterMs'>,
  random: () => number = Math.random,
): number {
  if (failure.retryAfterMs !== null && failure.retryAfterMs >= 0) {
    const asked = Math.min(failure.retryAfterMs, RETRY_AFTER_CAP_MS);
    return Math.round(asked + asked * 0.1 * random());
  }
  const step = Math.min(
    BACKOFF_CAP_MS,
    BACKOFF_BASE_MS * 2 ** Math.max(0, attempt - 1),
  );
  return Math.round(step * (0.5 + 0.5 * random()));
}

/**
 * What a permanent failure does to the source (HU-031, HU-032, HU-033):
 *  - a private integration whose credentials were rejected or whose store is
 *    gone becomes REVOKED (its credentials are deleted, its publications
 *    NOT_CURRENT);
 *  - a public source whose permission was withdrawn (401/403, explicit) or
 *    whose site is gone becomes PAUSED until the staff reviews it;
 *  - other permanent errors leave the source as it is.
 */
export function permanentFailureTransition(
  kind: SourceKind,
  isPrivateIntegration: boolean,
  failure: ClassifiedFailure,
): { to: 'REVOKED' | 'PAUSED'; reason: string } | null {
  if (failure.kind !== 'PERMANENT' || failure.reason === null) return null;
  if (failure.reason === 'OTHER') return null;
  if (kind === 'FILE_IMPORT') return null;
  if (isPrivateIntegration || kind === 'SHOPIFY' || kind === 'WOOCOMMERCE') {
    return { to: 'REVOKED', reason: failure.reason };
  }
  return { to: 'PAUSED', reason: failure.reason };
}
