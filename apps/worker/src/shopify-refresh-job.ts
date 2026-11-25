import type { ExecutionOutcome } from '@dentsupply/catalog';
import type {
  PendingRefreshRequest,
  RefreshSkipped,
  ShopifyRefreshOutbox,
} from '@dentsupply/integrations';
import { MAX_SYNC_ATTEMPTS } from '@dentsupply/catalog';
import { z } from 'zod';
import type { JobAttempt } from './catalog-sync-job.js';
import {
  SYNC_JOB_OPTIONS,
  SyncRetryError,
  SyncStopError,
} from './sync-queue.js';

/** Refreshes one product read from the Shopify API after a webhook (HU-031). */
export const SHOPIFY_REFRESH_JOB = 'catalog.shopify-refresh';
/** Moves the outbox rows (full syncs, product refreshes) into the queue. */
export const CATALOG_DRAIN_JOB = 'catalog.drain-outboxes';
export const CATALOG_DRAIN_SCHEDULER_ID = 'catalog-drain-outboxes';
/** Webhook refreshes and new connections should start within seconds. */
export const CATALOG_DRAIN_EVERY_MS = 15_000;

export const shopifyRefreshPayloadSchema = z.object({
  requestId: z.uuid(),
  sourceId: z.uuid(),
});

export interface ShopifyRefreshJobDeps {
  refresh(
    requestId: string,
    attempt: JobAttempt,
  ): Promise<ExecutionOutcome | RefreshSkipped>;
  /** Matching of the source after a refresh that changed publications. */
  runMatch?(sourceId: string): Promise<unknown>;
}

const FIRST_ATTEMPT: JobAttempt = {
  attempt: 1,
  maxAttempts: MAX_SYNC_ATTEMPTS,
};

/**
 * Pure handler of the `catalog.shopify-refresh` job. Same rules as a full
 * sync (HU-036): a transient failure with attempts left is retried with the
 * backoff, a permanent or exhausted one stops (the executor already revoked
 * the source when its token was rejected).
 */
export async function handleShopifyRefreshJob(
  data: unknown,
  deps: ShopifyRefreshJobDeps,
  job: JobAttempt = FIRST_ATTEMPT,
): Promise<ExecutionOutcome | RefreshSkipped> {
  const payload = shopifyRefreshPayloadSchema.parse(data);
  const outcome = await deps.refresh(payload.requestId, job);
  switch (outcome.status) {
    case 'RETRY':
      throw new SyncRetryError(outcome.failure, outcome.summary.runId);
    case 'FAILED':
      throw new SyncStopError(outcome.failure, outcome.summary.runId);
    case 'SKIPPED':
      return outcome;
    case 'COMPLETED':
    case 'PARTIAL':
      await deps.runMatch?.(payload.sourceId);
      return outcome;
  }
}

/** The part of a BullMQ queue the drain needs (so tests can fake it). */
export interface RefreshJobQueue {
  add(
    name: string,
    data: { requestId: string; sourceId: string },
    options: typeof SYNC_JOB_OPTIONS & { jobId: string },
  ): Promise<unknown>;
}

/** Moves the queued product refreshes into the catalog queue (job id = request id). */
export function drainShopifyRefreshes(
  outbox: Pick<ShopifyRefreshOutbox, 'drain'>,
  queue: RefreshJobQueue,
  now?: Date,
): Promise<number> {
  return outbox.drain(async (request: PendingRefreshRequest) => {
    await queue.add(
      SHOPIFY_REFRESH_JOB,
      { requestId: request.id, sourceId: request.sourceId },
      { ...SYNC_JOB_OPTIONS, jobId: request.id },
    );
  }, now);
}

export interface DrainJobDeps {
  drainSyncRequests(): Promise<number>;
  drainRefreshes(): Promise<number>;
}

/** Pure handler of the `catalog.drain-outboxes` job. */
export async function handleDrainOutboxesJob(
  deps: DrainJobDeps,
): Promise<{ syncs: number; refreshes: number }> {
  return {
    syncs: await deps.drainSyncRequests(),
    refreshes: await deps.drainRefreshes(),
  };
}
