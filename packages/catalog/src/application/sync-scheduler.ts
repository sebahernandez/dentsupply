import type { PrismaClient } from '@dentsupply/db';
import { isSyncDue, readSyncPolicy } from '../domain/sync-policy.js';
import type { SourceKind } from '../domain/types.js';
import type { ReconciliationQueue } from '../subscriptions/sync-request-outbox.js';
import { systemClock, type Clock } from './ports.js';

export interface SyncSchedulerDeps {
  prisma: PrismaClient;
  /** Where due syncs are requested (the outbox the worker drains). */
  queue: ReconciliationQueue;
  /** Only kinds with a connector are scheduled (a source without one idles). */
  kinds: () => SourceKind[];
  clock?: Clock;
}

/**
 * Applies the sync policy of each source (HU-030): private integrations get a
 * full reconciliation every 24 hours and public sources sync at most once
 * every 24 hours. It only REQUESTS the run (through the same outbox the
 * subscription uses); the executor still decides whether it may run, so a
 * source that is paused, unverified or expired is never synced just because
 * it was scheduled.
 */
export class SyncScheduler {
  private readonly clock: Clock;

  constructor(private readonly deps: SyncSchedulerDeps) {
    this.clock = deps.clock ?? systemClock;
  }

  /** Requests every due sync. Returns the ids of the sources requested. */
  async tick(now: Date = this.clock.now()): Promise<string[]> {
    const kinds = this.deps.kinds();
    if (kinds.length === 0) return [];
    const sources = await this.deps.prisma.source.findMany({
      where: { status: 'ACTIVE', kind: { in: kinds } },
      select: { id: true, kind: true, syncPolicy: true },
      orderBy: { id: 'asc' },
    });
    if (sources.length === 0) return [];
    const ids = sources.map((s) => s.id);
    const [runs, requests] = await Promise.all([
      this.deps.prisma.syncRun.groupBy({
        by: ['sourceId'],
        // Only full runs count: a webhook refresh must not defer the daily
        // reconciliation.
        where: { sourceId: { in: ids }, scope: 'FULL' },
        _max: { startedAt: true },
      }),
      this.deps.prisma.syncRequest.groupBy({
        by: ['sourceId'],
        where: { sourceId: { in: ids } },
        _max: { createdAt: true },
      }),
    ]);
    const lastRun = new Map(runs.map((r) => [r.sourceId, r._max.startedAt]));
    const lastRequest = new Map(
      requests.map((r) => [r.sourceId, r._max.createdAt]),
    );
    const requested: string[] = [];
    for (const source of sources) {
      const policy = readSyncPolicy(source.syncPolicy);
      const run = lastRun.get(source.id) ?? null;
      const request = lastRequest.get(source.id) ?? null;
      // A request already made counts as activity: it may be waiting in the
      // queue, so it must not be asked again before the period passes.
      const last =
        run && request ? (run > request ? run : request) : (run ?? request);
      if (!isSyncDue(policy, last, now)) continue;
      await this.deps.queue.requestFullSync(
        source.id,
        policy.mode === 'PUBLIC'
          ? 'SCHEDULED_PUBLIC'
          : 'SCHEDULED_RECONCILIATION',
      );
      requested.push(source.id);
    }
    return requested;
  }
}
