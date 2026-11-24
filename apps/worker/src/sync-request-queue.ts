import type {
  PendingSyncRequest,
  SyncRequestOutbox,
} from '@dentsupply/catalog';
import {
  CATALOG_SYNC_JOB,
  type CatalogReconciliationPayload,
} from './catalog-sync-job.js';
import { SYNC_JOB_OPTIONS } from './sync-queue.js';

/** The part of a BullMQ queue the drain needs (so tests can fake it). */
export interface JobQueue {
  add(
    name: string,
    data: CatalogReconciliationPayload,
    options: typeof SYNC_JOB_OPTIONS & { jobId: string },
  ): Promise<unknown>;
}

/**
 * Moves the full-reconciliation requests recorded in the database into the
 * `catalog.sync-run` queue. The request id is the job id, so a repeated
 * delivery (the outbox is at-least-once) never queues the same run twice.
 */
export function drainSyncRequests(
  outbox: Pick<SyncRequestOutbox, 'drain'>,
  queue: JobQueue,
  now?: Date,
): Promise<number> {
  return outbox.drain(async (request: PendingSyncRequest) => {
    await queue.add(
      CATALOG_SYNC_JOB,
      {
        sourceId: request.sourceId,
        reason: request.reason,
        requestId: request.id,
      },
      {
        ...SYNC_JOB_OPTIONS,
        jobId: request.id,
      },
    );
  }, now);
}
