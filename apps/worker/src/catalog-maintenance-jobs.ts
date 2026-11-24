import type { RemapSummary } from '@dentsupply/catalog';
import { z } from 'zod';

/** Remap of a source from its stored originals (HU-037). */
export const CATALOG_REMAP_JOB = 'catalog.remap';
/** Requests the syncs the policy of each source says are due (HU-030). */
export const CATALOG_SCHEDULE_JOB = 'catalog.schedule-syncs';
export const CATALOG_SCHEDULE_SCHEDULER_ID = 'catalog-schedule-syncs';
/** How often the scheduler looks for due syncs. */
export const CATALOG_SCHEDULE_EVERY_MS = 10 * 60 * 1000;

export const catalogRemapPayloadSchema = z.object({
  sourceId: z.uuid(),
  /** Remap even the publications already derived with the current mapper. */
  force: z.boolean().optional(),
});

export interface CatalogRemapJobDeps {
  remap(sourceId: string, options: { force: boolean }): Promise<RemapSummary>;
  /** Links are re-evaluated afterwards; manual ones are preserved. */
  runMatch?(sourceId: string): Promise<unknown>;
}

/** Pure handler of the `catalog.remap` job. */
export async function handleCatalogRemapJob(
  data: unknown,
  deps: CatalogRemapJobDeps,
): Promise<RemapSummary> {
  const payload = catalogRemapPayloadSchema.parse(data);
  const summary = await deps.remap(payload.sourceId, {
    force: payload.force ?? false,
  });
  await deps.runMatch?.(payload.sourceId);
  return summary;
}

export interface CatalogScheduleJobDeps {
  /** SyncScheduler.tick: requests the due syncs; returns their source ids. */
  tick(): Promise<string[]>;
  /** Hands the requests to the catalog queue; returns how many. */
  drainSyncRequests(): Promise<number>;
}

/** Pure handler of the `catalog.schedule-syncs` job. */
export async function handleCatalogScheduleJob(
  deps: CatalogScheduleJobDeps,
): Promise<{ requested: number; enqueued: number }> {
  const requested = await deps.tick();
  const enqueued = await deps.drainSyncRequests();
  return { requested: requested.length, enqueued };
}
