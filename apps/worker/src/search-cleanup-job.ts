import type { SearchCleanupResult } from '@dentsupply/db';

/** Queue and job of the data-retention sweep of the anonymous search state. */
export const SEARCH_QUEUE = 'search';
export const SEARCH_CLEANUP_JOB = 'search.cleanup';
/** The sweep runs every hour (pending queries live 24 hours, IP hashes 30 days). */
export const SEARCH_CLEANUP_EVERY_MS = 60 * 60 * 1000;
/** Id of the repeatable job scheduler (upserting it twice keeps one schedule). */
export const SEARCH_CLEANUP_SCHEDULER_ID = 'search-cleanup';

export interface SearchCleanupJobDeps {
  cleanup(now: Date): Promise<SearchCleanupResult>;
  now?(): Date;
}

/**
 * Pure handler of the `search.cleanup` job (HU-001, HU-002): deletes the IP
 * hashes older than 30 days and the pending queries older than 24 hours.
 * Idempotent, so a retry or an overlapping run is harmless. The result only
 * has counts: nothing about the deleted content is returned or logged.
 */
export async function handleSearchCleanupJob(
  deps: SearchCleanupJobDeps,
): Promise<SearchCleanupResult> {
  return deps.cleanup(deps.now?.() ?? new Date());
}
