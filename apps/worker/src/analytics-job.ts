import type { CloseResult } from '@dentsupply/catalog';

/** Queue and job of the weekly analytics close (HU-055). */
export const ANALYTICS_QUEUE = 'analytics';
export const ANALYTICS_CLOSE_JOB = 'analytics.close-weeks';
/**
 * Hourly: a week closes within an hour of Monday 00:00 (America/Santiago). The
 * close is idempotent, so a retry or an overlapping run is harmless.
 */
export const ANALYTICS_CLOSE_EVERY_MS = 60 * 60 * 1000;
export const ANALYTICS_CLOSE_SCHEDULER_ID = 'analytics-close-weeks';

export interface AnalyticsCloseDeps {
  /** WeekCloser.closeFinishedWeeks: persists counts, deletes keys and salts. */
  closeFinishedWeeks(now: Date): Promise<CloseResult>;
  now?(): Date;
}

/** Pure handler of the `analytics.close-weeks` job; returns only counts. */
export async function handleAnalyticsCloseJob(
  deps: AnalyticsCloseDeps,
): Promise<CloseResult> {
  return deps.closeFinishedWeeks(deps.now?.() ?? new Date());
}
