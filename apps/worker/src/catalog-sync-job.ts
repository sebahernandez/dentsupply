import { isAbsolute, relative, resolve } from 'node:path';
import {
  FileImportFeed,
  type PublicationFeed,
  type SyncRunSummary,
} from '@dentsupply/catalog';
import { z } from 'zod';

/** Queue and job names of the catalog sync (task 06a). */
export const CATALOG_QUEUE = 'catalog';
export const CATALOG_SYNC_JOB = 'catalog.sync-run';

export const catalogSyncPayloadSchema = z.object({
  sourceId: z.uuid(),
  /** File name relative to the import directory (FILE_IMPORT sources). */
  file: z.string().min(1).max(255),
});
export type CatalogSyncPayload = z.infer<typeof catalogSyncPayloadSchema>;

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
}

/** Pure handler of the `catalog.sync-run` job: validates, then runs the sync. */
export async function handleCatalogSyncJob(
  data: unknown,
  deps: CatalogSyncJobDeps,
): Promise<SyncRunSummary> {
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
  return summary;
}
