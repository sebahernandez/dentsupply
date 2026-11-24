import type { SweepResult } from '@dentsupply/catalog';

/** Queue and job of the subscription lifecycle (HU-040). */
export const SUBSCRIPTION_QUEUE = 'subscriptions';
export const SUBSCRIPTION_SWEEP_JOB = 'subscription.sweep';
/**
 * The sweep runs every minute: expiry takes effect within a minute of the end
 * date (there is no grace period) and the state it derives is idempotent, so
 * a retry or an overlapping run is harmless. The panel itself never waits for
 * it: access is computed from the periods on every request.
 */
export const SUBSCRIPTION_SWEEP_EVERY_MS = 60 * 1000;
/** Id of the repeatable job scheduler (upserting it twice keeps one schedule). */
export const SUBSCRIPTION_SWEEP_SCHEDULER_ID = 'subscription-sweep';

export interface SubscriptionSweepDeps {
  /**
   * Expiry, reactivation and reminders for every managed supplier
   * (SubscriptionLifecycleService.sweep).
   */
  sweep(now: Date): Promise<SweepResult>;
  /**
   * Hands the full-reconciliation requests recorded by the API (and by the
   * sweep itself on a reactivation) to the catalog queue. Returns how many.
   */
  drainSyncRequests(): Promise<number>;
  now?(): Date;
}

export interface SubscriptionSweepResult extends SweepResult {
  syncRequestsEnqueued: number;
}

/**
 * Pure handler of the `subscription.sweep` job. The sweep runs first, so the
 * reconciliations requested by a reactivation of this very tick are enqueued
 * in the same run. A failure of either step fails the job (BullMQ records it
 * and the next tick retries), but the other step still runs: a sweep error
 * never leaves queued reconciliations waiting.
 */
export async function handleSubscriptionSweepJob(
  deps: SubscriptionSweepDeps,
): Promise<SubscriptionSweepResult> {
  const now = deps.now?.() ?? new Date();
  let swept: SweepResult | null = null;
  let sweepError: unknown;
  try {
    swept = await deps.sweep(now);
  } catch (error) {
    sweepError = error;
  }
  const syncRequestsEnqueued = await deps.drainSyncRequests();
  if (swept === null) throw sweepError;
  return { ...swept, syncRequestsEnqueued };
}
