import { isAbsolute, relative, resolve } from 'node:path';
import {
  FileImportFeed,
  INCREMENTAL_SYNC_REASON,
  MAX_SYNC_ATTEMPTS,
  type ExecuteRequest,
  type ExecutionOutcome,
  type MatchRunSummary,
} from '@dentsupply/catalog';
import { z } from 'zod';
import { SyncRetryError, SyncStopError } from './sync-queue.js';

/** Queue and job names of the catalog sync (task 06a). */
export const CATALOG_QUEUE = 'catalog';
export const CATALOG_SYNC_JOB = 'catalog.sync-run';
/** Matching of publications against the canonical catalog (task 06b). */
export const CATALOG_MATCH_JOB = 'catalog.match';

export const catalogSyncPayloadSchema = z.object({
  sourceId: z.uuid(),
  /** File name relative to the import directory (FILE_IMPORT sources). */
  file: z.string().min(1).max(255),
});
export type CatalogSyncPayload = z.infer<typeof catalogSyncPayloadSchema>;

/**
 * Full reconciliation of a source through its connector (no import file):
 * requested by the scheduler (HU-030), when a subscription starts again
 * (HU-040) and by the connectors themselves. A job with a `file` is a
 * FILE_IMPORT run as before.
 */
export const catalogReconciliationPayloadSchema = z.object({
  sourceId: z.uuid(),
  reason: z.string().min(1).max(100),
  /** The outbox row that asked for it (also the job id). */
  requestId: z.uuid().optional(),
});
export type CatalogReconciliationPayload = z.infer<
  typeof catalogReconciliationPayloadSchema
>;

export class InvalidImportPathError extends Error {
  constructor() {
    super('Import file must be inside the import directory');
    this.name = 'InvalidImportPathError';
  }
}

/**
 * Resolves the job's file inside the import directory. Absolute paths and
 * anything that escapes the directory (../) are rejected, so a forged job
 * cannot read arbitrary files.
 */
export function resolveImportFile(importDir: string, file: string): string {
  if (isAbsolute(file) || file.includes('\0'))
    throw new InvalidImportPathError();
  const base = resolve(importDir);
  const target = resolve(base, file);
  const rel = relative(base, target);
  if (rel === '' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new InvalidImportPathError();
  }
  return target;
}

/** Which attempt of the job this is (BullMQ `attemptsMade + 1`, `opts.attempts`). */
export interface JobAttempt {
  attempt: number;
  maxAttempts: number;
}

export interface CatalogSyncJobDeps {
  importDir: string;
  /** One attempt of a sync (SyncExecutor.execute). */
  execute(request: ExecuteRequest): Promise<ExecutionOutcome>;
  /**
   * Matching of the source after a sync (HU-026). Idempotent, so a retry of
   * the job after a matching failure is safe.
   */
  runMatch?(sourceId: string): Promise<unknown>;
}

export const catalogMatchPayloadSchema = z.object({
  /** Only this source; omitted = every publication (after a canonical load). */
  sourceId: z.uuid().optional(),
});

export interface CatalogMatchJobDeps {
  runMatch(scope: { sourceId?: string }): Promise<MatchRunSummary>;
}

/** Pure handler of the `catalog.match` job. */
export async function handleCatalogMatchJob(
  data: unknown,
  deps: CatalogMatchJobDeps,
): Promise<MatchRunSummary> {
  const payload = catalogMatchPayloadSchema.parse(data ?? {});
  return deps.runMatch(payload.sourceId ? { sourceId: payload.sourceId } : {});
}

const FIRST_ATTEMPT: JobAttempt = {
  attempt: 1,
  maxAttempts: MAX_SYNC_ATTEMPTS,
};

/**
 * Pure handler of the `catalog.sync-run` job (HU-036): validates, runs one
 * attempt and turns its outcome into what the queue must do. A transient
 * failure with attempts left throws `SyncRetryError` (BullMQ retries with the
 * backoff strategy); a permanent, unknown or exhausted failure throws
 * `SyncStopError` (never retried). Completed, partial and skipped syncs are
 * not errors.
 */
export async function handleCatalogSyncJob(
  data: unknown,
  deps: CatalogSyncJobDeps,
  job: JobAttempt = FIRST_ATTEMPT,
): Promise<ExecutionOutcome> {
  const hasFile = typeof data === 'object' && data !== null && 'file' in data;
  const request: ExecuteRequest = hasFile
    ? (() => {
        const payload = catalogSyncPayloadSchema.parse(data);
        const path = resolveImportFile(deps.importDir, payload.file);
        return {
          sourceId: payload.sourceId,
          feed: new FileImportFeed(path),
          ...job,
        };
      })()
    : (() => {
        const payload = catalogReconciliationPayloadSchema.parse(data);
        return {
          sourceId: payload.sourceId,
          // The hourly read of a store without webhooks (HU-032).
          ...(payload.reason === INCREMENTAL_SYNC_REASON
            ? { scope: 'INCREMENTAL' as const }
            : {}),
          ...job,
        };
      })();

  const outcome = await deps.execute(request);
  switch (outcome.status) {
    case 'RETRY':
      throw new SyncRetryError(outcome.failure, outcome.summary.runId);
    case 'FAILED':
      throw new SyncStopError(outcome.failure, outcome.summary.runId);
    case 'SKIPPED':
      return outcome;
    case 'COMPLETED':
    case 'PARTIAL':
      // The source changed (new or updated publications): classify them.
      await deps.runMatch?.(request.sourceId);
      return outcome;
  }
}
