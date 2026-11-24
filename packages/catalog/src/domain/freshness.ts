import { D, type DecimalValue } from './decimal.js';
import type { StockState } from './types.js';

/**
 * Freshness threshold of prices and stock (HU-034, HU-035): the same for every
 * source. It is the ONLY place that defines it.
 */
export const FRESHNESS_THRESHOLD_HOURS = 72;
export const FRESHNESS_THRESHOLD_MS = FRESHNESS_THRESHOLD_HOURS * 3_600_000;

/** The latest finished sync run of a source. */
export interface LatestRun {
  status: 'COMPLETED' | 'FAILED' | 'PARTIAL';
  startedAt: Date;
}

/** A source whose latest finished sync did not complete (HU-006). */
export function hasIncompleteCoverage(
  latestRun: LatestRun | undefined,
): boolean {
  return latestRun?.status === 'FAILED' || latestRun?.status === 'PARTIAL';
}

/**
 * Whether the latest run could not confirm the offer since it was verified:
 * the run began after the verification and did not complete.
 */
function unconfirmedByLatestRun(
  verifiedAt: Date | null,
  latestRun: LatestRun | undefined,
): boolean {
  if (!hasIncompleteCoverage(latestRun)) return false;
  return (
    verifiedAt === null ||
    (latestRun as LatestRun).startedAt.getTime() > verifiedAt.getTime()
  );
}

/**
 * A price (or stock) is stale when it was last verified MORE than 72 hours
 * ago, or when the latest sync of its source failed or was partial after the
 * verification. A successful sync that sees the publication again counts as a
 * verification even when nothing changed (HU-034).
 */
export function isStale(
  verifiedAt: Date | null,
  latestRun: LatestRun | undefined,
  now: Date,
): boolean {
  if (
    verifiedAt !== null &&
    now.getTime() - verifiedAt.getTime() > FRESHNESS_THRESHOLD_MS
  ) {
    return true;
  }
  return unconfirmedByLatestRun(verifiedAt, latestRun);
}

export type StockAvailability = 'AVAILABLE' | 'OUT_OF_STOCK' | 'BACKORDER';
export type StockPresentationState =
  'CONFIRMED' | 'REPORTED' | 'UNKNOWN' | 'STALE';

/**
 * What a professional may know about the stock of an offer. It deliberately
 * has NO quantity: the exact quantity is for the staff only (HU-035).
 */
export interface StockPresentation {
  state: StockPresentationState;
  /** Null when UNKNOWN or STALE: a stale stock is never shown as available. */
  availability: StockAvailability | null;
}

export interface StockInput {
  stockState: StockState;
  /** Exact quantity as stored; only used to decide CONFIRMED. */
  stockQuantity: string | null;
  inventoryTracked: boolean;
  isPrivateIntegration: boolean;
  verifiedAt: Date | null;
  latestRun: LatestRun | undefined;
  now: Date;
}

const AVAILABILITY: Record<
  Exclude<StockState, 'UNKNOWN'>,
  StockAvailability
> = {
  IN_STOCK: 'AVAILABLE',
  OUT_OF_STOCK: 'OUT_OF_STOCK',
  BACKORDER: 'BACKORDER',
};

/**
 * Derives the stock presentation (HU-035):
 *  - UNKNOWN: the source gave no stock data at all;
 *  - STALE: verified more than 72 hours ago, or the source's latest sync
 *    failed or was partial after the verification (never shown as available);
 *  - CONFIRMED: a private integration that tracks inventory and gave a
 *    verifiable quantity (zero or less is out of stock);
 *  - REPORTED: availability without a verifiable quantity.
 */
export function deriveStockPresentation(input: StockInput): StockPresentation {
  if (input.stockState === 'UNKNOWN') {
    return { state: 'UNKNOWN', availability: null };
  }
  if (isStale(input.verifiedAt, input.latestRun, input.now)) {
    return { state: 'STALE', availability: null };
  }
  const quantity =
    input.stockQuantity === null ? null : new D(input.stockQuantity);
  const confirmed =
    input.isPrivateIntegration && input.inventoryTracked && quantity !== null;
  if (confirmed) {
    return {
      state: 'CONFIRMED',
      availability:
        input.stockState === 'BACKORDER'
          ? 'BACKORDER'
          : (quantity as DecimalValue).gt(0)
            ? 'AVAILABLE'
            : 'OUT_OF_STOCK',
    };
  }
  return { state: 'REPORTED', availability: AVAILABILITY[input.stockState] };
}
