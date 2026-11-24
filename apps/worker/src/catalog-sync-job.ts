import { isAbsolute, relative, resolve } from 'node:path';
import {
  FileImportFeed,
  type MatchRunSummary,
  type PublicationFeed,
  type SyncRunSummary,
} from '@dentsupply/catalog';
import { z } from 'zod';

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
 * Full reconciliation of a private integration (no import file): requested
 * when a subscription starts again (HU-040) and, from 7c/7d on, by the
 * connectors themselves. A job with a `file` is a FILE_IMPORT run as before.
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

/** Result of a reconciliation that no connector can run yet. */
export interface ReconciliationSkipped {
  status: 'SKIPPED';
  sourceId: string;
  reason: 'NO_CONNECTOR';
}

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

export interface CatalogSyncJobDeps {
  importDir: string;
  runSync(sourceId: string, feed: PublicationFeed): Promise<SyncRunSummary>;
  /**
   * Matching of the source after a successful sync (HU-026). Idempotent, so a
   * retry of the job after a matching failure is safe.
   */
  runMatch?(sourceId: string): Promise<unknown>;
  /**
   * Full reconciliation of a private integration through its connector. The
   * connectors arrive with 7c (Shopify) and 7d (WooCommerce); until then the
   * worker has none and reports the run as skipped.
   */
  reconcileSource?(
    sourceId: string,
    reason: string,
  ): Promise<SyncRunSummary | ReconciliationSkipped>;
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

/** Pure handler of the `catalog.sync-run` job: validates, then runs the sync. */
export async function handleCatalogSyncJob(
  data: unknown,
  deps: CatalogSyncJobDeps,
): Promise<SyncRunSummary | ReconciliationSkipped> {
  const hasFile = typeof data === 'object' && data !== null && 'file' in data;
  if (!hasFile) return handleReconciliation(data, deps);
  const payload = catalogSyncPayloadSchema.parse(data);
  const path = resolveImportFile(deps.importDir, payload.file);
  const summary = await deps.runSync(
    payload.sourceId,
    new FileImportFeed(path),
  );
  if (summary.status === 'FAILED') {
    // Surface the failure to the queue (retried with backoff; runs are idempotent).
    throw new Error(
      `Sync run ${summary.runId} failed: ${summary.errorCode ?? 'unknown'}`,
    );
  }
  // The source changed (new or updated publications): classify them.
  await deps.runMatch?.(payload.sourceId);
  return summary;
}

async function handleReconciliation(
  data: unknown,
  deps: CatalogSyncJobDeps,
): Promise<SyncRunSummary | ReconciliationSkipped> {
  const payload = catalogReconciliationPayloadSchema.parse(data);
  if (!deps.reconcileSource) {
    return {
      status: 'SKIPPED',
      sourceId: payload.sourceId,
      reason: 'NO_CONNECTOR',
    };
  }
  const result = await deps.reconcileSource(payload.sourceId, payload.reason);
  if (result.status === 'FAILED') {
    throw new Error(
      `Reconciliation of ${payload.sourceId} failed: ${'errorCode' in result ? (result.errorCode ?? 'unknown') : 'unknown'}`,
    );
  }
  if (result.status !== 'SKIPPED') await deps.runMatch?.(payload.sourceId);
  return result;
}
