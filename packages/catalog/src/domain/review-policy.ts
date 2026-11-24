import { D } from './decimal.js';
import type {
  BaseUnit,
  MatchReviewReason,
  NeedsReviewReason,
  ReviewReason,
} from './types.js';

/** Why a review request was refused. Maps to HTTP statuses at the edge. */
export type ReviewErrorCode =
  | 'REASON_REQUIRED'
  | 'REASON_TOO_LONG'
  | 'COMMENT_TOO_LONG'
  | 'INVALID_CORRECTION'
  | 'PUBLICATION_NOT_FOUND'
  | 'VARIANT_NOT_FOUND'
  | 'NOTHING_TO_REVERT';

export class ReviewError extends Error {
  constructor(
    readonly code: ReviewErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'ReviewError';
  }
}

export const REASON_MAX_LENGTH = 500;
export const COMMENT_MAX_LENGTH = 1000;

/** The motive of a manual decision: mandatory, trimmed, bounded. */
export function parseReason(input: unknown): string {
  const reason = typeof input === 'string' ? input.trim() : '';
  if (reason === '') throw new ReviewError('REASON_REQUIRED');
  if (reason.length > REASON_MAX_LENGTH)
    throw new ReviewError('REASON_TOO_LONG');
  return reason;
}

/** Optional report comment: empty means "none". */
export function parseComment(input: unknown): string | null {
  if (input === undefined || input === null) return null;
  const comment = typeof input === 'string' ? input.trim() : '';
  if (comment.length > COMMENT_MAX_LENGTH) {
    throw new ReviewError('COMMENT_TOO_LONG');
  }
  return comment === '' ? null : comment;
}

export const NORMALIZATION_REASONS: readonly NeedsReviewReason[] = [
  'UNKNOWN_PACK_SIZE',
  'AMBIGUOUS_PRESENTATION',
  'AMBIGUOUS_PRICE',
];

export interface ReviewStateInput {
  /** Automatic normalization reasons. */
  needsReview: readonly NeedsReviewReason[];
  /** Normalization reasons a reviewer closed. */
  resolved: readonly NeedsReviewReason[];
  /** Effective (override-aware) units per pack. */
  unitsPerPack: number | null;
  /** Reasons of the latest automatic matching. */
  matchReasons: readonly MatchReviewReason[];
  openReports: number;
}

/**
 * The reasons that keep a publication in the review queue. A pack size
 * reason closes by itself once a unit count is known (a manual override), and
 * every other normalization reason closes when a reviewer resolves it.
 */
export function openReviewReasons(input: ReviewStateInput): ReviewReason[] {
  const open: ReviewReason[] = [];
  for (const reason of NORMALIZATION_REASONS) {
    if (!input.needsReview.includes(reason)) continue;
    if (input.resolved.includes(reason)) continue;
    if (reason === 'UNKNOWN_PACK_SIZE' && input.unitsPerPack !== null) continue;
    open.push(reason);
  }
  for (const reason of ['IDENTIFIER_CONFLICT', 'TIE'] as const) {
    if (input.matchReasons.includes(reason)) open.push(reason);
  }
  if (input.openReports > 0) open.push('USER_REPORTED');
  return open;
}

export interface NormalizationCorrection {
  unitsPerPack?: number;
  packType?: string;
  unitType?: string;
  content?: { amount: string; unit: BaseUnit };
  brandSlug?: string;
  /** Normalization reasons the reviewer declares resolved. */
  resolves: NeedsReviewReason[];
}

const MAX_UNITS_PER_PACK = 1_000_000;

/** Validates a correction request (the transport schema is not trusted). */
export function parseNormalizationCorrection(
  input: Record<string, unknown>,
): NormalizationCorrection {
  const out: NormalizationCorrection = { resolves: [] };
  const fail = (message: string): never => {
    throw new ReviewError('INVALID_CORRECTION', message);
  };
  if (input.unitsPerPack !== undefined) {
    const n = input.unitsPerPack;
    if (
      !Number.isInteger(n) ||
      (n as number) < 1 ||
      (n as number) > MAX_UNITS_PER_PACK
    ) {
      fail('unitsPerPack must be a whole number between 1 and 1000000');
    }
    out.unitsPerPack = n as number;
  }
  for (const key of ['packType', 'unitType'] as const) {
    const value = input[key];
    if (value === undefined) continue;
    if (
      typeof value !== 'string' ||
      value.trim() === '' ||
      value.trim().length > 60
    ) {
      fail(`${key} must be a non-empty text of at most 60 characters`);
    }
    out[key] = (value as string).trim();
  }
  if (input.content !== undefined) {
    const content = input.content as {
      amount?: unknown;
      unit?: unknown;
    } | null;
    const amount = content?.amount;
    const unit = content?.unit;
    if (
      typeof amount !== 'string' ||
      !/^\d+(\.\d+)?$/.test(amount) ||
      new D(amount).lte(0) ||
      (unit !== 'G' && unit !== 'ML' && unit !== 'MM' && unit !== 'UNIT')
    ) {
      fail(
        'content must be { amount: "<positive decimal>", unit: G|ML|MM|UNIT }',
      );
    }
    out.content = {
      amount: new D(amount as string).toFixed(),
      unit: unit as BaseUnit,
    };
  }
  if (input.brandSlug !== undefined) {
    if (typeof input.brandSlug !== 'string' || input.brandSlug.trim() === '') {
      fail('brandSlug must be a brand slug');
    }
    out.brandSlug = (input.brandSlug as string).trim();
  }
  if (input.resolves !== undefined) {
    if (
      !Array.isArray(input.resolves) ||
      input.resolves.some(
        (r) => !NORMALIZATION_REASONS.includes(r as NeedsReviewReason),
      )
    ) {
      fail('resolves must list normalization reasons');
    }
    out.resolves = [...new Set(input.resolves as NeedsReviewReason[])];
  }
  const changes =
    out.unitsPerPack !== undefined ||
    out.packType !== undefined ||
    out.unitType !== undefined ||
    out.content !== undefined ||
    out.brandSlug !== undefined ||
    out.resolves.length > 0;
  if (!changes) fail('the correction changes nothing');
  return out;
}
