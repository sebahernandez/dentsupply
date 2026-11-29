import {
  MAX_PROCESSING_ATTEMPTS,
  PROCESSING_BACKOFF_MS,
  type ListProcessingOutbox,
  type PendingProcessingRequest,
  type ProcessOutcome,
  type VersionSearchOutcome,
  type VersionSearchOutbox,
  type SweepResult,
} from '@dentsupply/ingestion';

/** Queue and jobs of list ingestion (HU-016..HU-023). */
export const INGESTION_QUEUE = 'ingestion';
export const PROCESS_LIST_JOB = 'ingestion.process-list';
export const SEARCH_VERSION_JOB = 'ingestion.search-version';
export const INGESTION_DRAIN_JOB = 'ingestion.drain';
export const INGESTION_SWEEP_JOB = 'ingestion.sweep';
/** The outbox is handed to the queue every few seconds: the owner is waiting. */
export const INGESTION_DRAIN_EVERY_MS = 5_000;
export const INGESTION_DRAIN_SCHEDULER_ID = 'ingestion-drain';
/** Stuck runs (10 minutes) and leftover files are swept every minute. */
export const INGESTION_SWEEP_EVERY_MS = 60_000;
export const INGESTION_SWEEP_SCHEDULER_ID = 'ingestion-sweep';

/**
 * Options of every `ingestion.process-list` job (HU-017): 3 attempts in total
 * with exponential backoff. Only transient errors are thrown by the handler
 * (permanent ones end the list in FAILED and the job completes), so BullMQ
 * only retries what is worth retrying.
 */
export const INGESTION_JOB_OPTIONS = {
  attempts: MAX_PROCESSING_ATTEMPTS,
  backoff: { type: 'exponential' as const, delay: PROCESSING_BACKOFF_MS },
  removeOnComplete: 100,
  removeOnFail: 500,
};

export interface ProcessListPayload {
  requestId: string;
}

export interface ProcessListDeps {
  process(
    requestId: string,
    attempt: { attempt: number; maxAttempts: number },
  ): Promise<ProcessOutcome>;
}

/**
 * Handler of `ingestion.process-list`. Idempotent: a repeated or stale
 * delivery is skipped by the service. A TransientIngestionError propagates so
 * that BullMQ retries it; the list stays PROCESSING meanwhile.
 */
export function handleProcessListJob(
  payload: ProcessListPayload,
  deps: ProcessListDeps,
  attempt: { attempt: number; maxAttempts: number },
): Promise<ProcessOutcome> {
  return deps.process(payload.requestId, attempt);
}

/** The part of a BullMQ queue the drain needs (so tests can fake it). */
export interface ProcessJobQueue {
  add(
    name: string,
    data: ProcessListPayload,
    options: typeof INGESTION_JOB_OPTIONS & { jobId: string },
  ): Promise<unknown>;
}

/**
 * Moves the processing requests recorded by the API into the queue. The
 * request id is the job id, so a repeated delivery never queues a list twice.
 */
export function drainListRequests(
  outbox: Pick<ListProcessingOutbox, 'drain'>,
  queue: ProcessJobQueue,
  now?: Date,
): Promise<number> {
  return outbox.drain(async (request: PendingProcessingRequest) => {
    await queue.add(
      PROCESS_LIST_JOB,
      { requestId: request.id },
      { ...INGESTION_JOB_OPTIONS, jobId: request.id },
    );
  }, now);
}

export function handleIngestionSweepJob(deps: {
  sweep(now: Date): Promise<SweepResult>;
  now?(): Date;
}): Promise<SweepResult> {
  return deps.sweep(deps.now?.() ?? new Date());
}

export interface SearchVersionPayload {
  requestId: string;
}

/**
 * Handler of `ingestion.search-version` (HU-021): the offer search of a
 * confirmed version. Same retry policy as list processing; an incomplete pass
 * throws a transient error so BullMQ retries only what is still pending.
 */
export function handleSearchVersionJob(
  payload: SearchVersionPayload,
  deps: {
    process(
      requestId: string,
      attempt: { attempt: number; maxAttempts: number },
    ): Promise<VersionSearchOutcome>;
  },
  attempt: { attempt: number; maxAttempts: number },
): Promise<VersionSearchOutcome> {
  return deps.process(payload.requestId, attempt);
}

/** Moves version-search requests recorded by the API into the queue. */
export function drainVersionSearches(
  outbox: Pick<VersionSearchOutbox, 'drain'>,
  queue: {
    add(
      name: string,
      data: SearchVersionPayload,
      options: typeof INGESTION_JOB_OPTIONS & { jobId: string },
    ): Promise<unknown>;
  },
  now?: Date,
): Promise<number> {
  return outbox.drain(async (request) => {
    await queue.add(
      SEARCH_VERSION_JOB,
      { requestId: request.id },
      { ...INGESTION_JOB_OPTIONS, jobId: request.id },
    );
  }, now);
}
