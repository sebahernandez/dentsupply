import {
  MAX_SYNC_ATTEMPTS,
  backoffDelayMs,
  classifyError,
  type ClassifiedFailure,
} from '@dentsupply/catalog';
import { UnrecoverableError } from 'bullmq';

/**
 * Options of every `catalog.sync-run` job (HU-036): up to 5 attempts in total,
 * waiting what the custom backoff strategy says (exponential with random
 * variation, or the server's Retry-After).
 */
export const SYNC_JOB_OPTIONS = {
  attempts: MAX_SYNC_ATTEMPTS,
  backoff: { type: 'custom' as const },
  removeOnComplete: 100,
  removeOnFail: 500,
};

/** A transient failure with attempts left: BullMQ must run the job again. */
export class SyncRetryError extends Error {
  constructor(
    readonly failure: ClassifiedFailure,
    readonly runId: string,
  ) {
    super(`Sync run ${runId} will be retried: ${failure.code}`);
    this.name = 'SyncRetryError';
  }
}

/** A failure that must NOT be retried (permanent, unknown or exhausted). */
export class SyncStopError extends UnrecoverableError {
  constructor(
    readonly failure: ClassifiedFailure,
    readonly runId: string,
  ) {
    super(`Sync run ${runId} failed: ${failure.code}`);
    this.name = 'SyncStopError';
  }
}

/** Failure of an error thrown by a job (a retry error carries its own). */
export function failureOf(error: unknown): ClassifiedFailure {
  return error instanceof SyncRetryError || error instanceof SyncStopError
    ? error.failure
    : classifyError(error);
}

/**
 * BullMQ `settings.backoffStrategy` factory: milliseconds before the next
 * attempt. `attemptsMade` counts the attempts already made (1 after the
 * first). The random source is injectable so tests are deterministic.
 */
export function createBackoffStrategy(
  random: () => number = Math.random,
): (attemptsMade: number, type?: string, error?: Error) => number {
  return (attemptsMade, _type, error) =>
    backoffDelayMs(attemptsMade, failureOf(error), random);
}

export const syncBackoffStrategy = createBackoffStrategy();
