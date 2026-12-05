import { Prisma, type PrismaClient } from '@dentsupply/db';
import type { PrismaCatalogStore } from '../infrastructure/prisma-catalog-store.js';
import type { ReconciliationQueue } from '../subscriptions/sync-request-outbox.js';
import { systemClock, type Clock } from './ports.js';

/** Audit actions that count as a manual sync of a source (HU-054, HU-058). */
export const MANUAL_SYNC_ACTIONS = [
  'supplier.integration.sync',
  'source.manual_sync',
] as const;
export type ManualSyncAction = (typeof MANUAL_SYNC_ACTIONS)[number];

/** Request reason the worker runs as a full reconciliation. */
export const MANUAL_SYNC_REASON = 'MANUAL_SYNC';

/** A run that has been RUNNING for longer than this is considered dead. */
const STALE_RUN_MS = 6 * 3_600_000;

export const HOUR_MS = 3_600_000;

export class ManualSyncError extends Error {
  constructor(
    readonly code: 'SOURCE_NOT_FOUND' | 'SOURCE_NOT_ACTIVE' | 'RATE_LIMITED',
    /** RATE_LIMITED: when the next manual sync is allowed. */
    readonly allowedAt: Date | null = null,
  ) {
    super(code);
    this.name = 'ManualSyncError';
  }
}

export type ManualSyncResult =
  | { outcome: 'QUEUED'; requestedAt: Date }
  | { outcome: 'ALREADY_RUNNING'; runId: string; startedAt: Date }
  | { outcome: 'ALREADY_QUEUED'; requestId: string; requestedAt: Date };

export interface ManualSyncRequest {
  sourceId: string;
  actorUserId: string;
  action: ManualSyncAction;
  /**
   * Minimum time between two manual syncs of the source; a function lets the
   * caller pick it from the source (public 24h, private 1h).
   */
  minIntervalMs:
    | number
    | ((source: { kind: string; isPrivateIntegration: boolean }) => number);
  /** Free text of the person asking (platform), audited. */
  reason?: string;
  /** When set, the source must belong to this supplier (404 otherwise). */
  supplierId?: string;
}

export interface ManualSyncDeps {
  prisma: PrismaClient;
  store: Pick<PrismaCatalogStore, 'withLock'>;
  queue: ReconciliationQueue;
  clock?: Clock;
}

/**
 * "Sync now" of one source (HU-054 for suppliers, HU-058 for the platform).
 * The whole decision runs under a per-source advisory lock, so concurrent
 * requests cannot create two syncs nor skip the rate limit:
 *
 *  1. a run in progress, or a request still waiting in the outbox, is
 *     returned as is (idempotent: nothing new is created);
 *  2. otherwise at most one manual sync per source per `minIntervalMs`: the
 *     rejection says when it is allowed again;
 *  3. otherwise a full reconciliation is requested and the request is audited
 *     (who, when, which source, why). The audit row is also the rate-limit
 *     record, so no new table is needed.
 */
export class ManualSyncService {
  private readonly clock: Clock;

  constructor(private readonly deps: ManualSyncDeps) {
    this.clock = deps.clock ?? systemClock;
  }

  async request(input: ManualSyncRequest): Promise<ManualSyncResult> {
    const { prisma } = this.deps;
    return this.deps.store.withLock(
      `manual-sync:${input.sourceId}`,
      async () => {
        const now = this.clock.now();
        const source = await prisma.source.findFirst({
          where: {
            id: input.sourceId,
            ...(input.supplierId ? { supplierId: input.supplierId } : {}),
          },
          select: {
            id: true,
            status: true,
            supplierId: true,
            kind: true,
            isPrivateIntegration: true,
          },
        });
        if (!source) throw new ManualSyncError('SOURCE_NOT_FOUND');

        const running = await prisma.syncRun.findFirst({
          where: {
            sourceId: source.id,
            status: 'RUNNING',
            startedAt: { gt: new Date(now.getTime() - STALE_RUN_MS) },
          },
          orderBy: { startedAt: 'desc' },
          select: { id: true, startedAt: true },
        });
        if (running) {
          return {
            outcome: 'ALREADY_RUNNING',
            runId: running.id,
            startedAt: running.startedAt,
          };
        }
        const waiting = await prisma.syncRequest.findFirst({
          where: { sourceId: source.id, enqueuedAt: null },
          orderBy: { createdAt: 'asc' },
          select: { id: true, createdAt: true },
        });
        if (waiting) {
          return {
            outcome: 'ALREADY_QUEUED',
            requestId: waiting.id,
            requestedAt: waiting.createdAt,
          };
        }
        if (source.status !== 'ACTIVE') {
          throw new ManualSyncError('SOURCE_NOT_ACTIVE');
        }
        const last = await prisma.auditEvent.findFirst({
          where: {
            action: { in: [...MANUAL_SYNC_ACTIONS] },
            targetType: 'source',
            targetId: source.id,
            result: 'success',
          },
          orderBy: { createdAt: 'desc' },
          select: { createdAt: true },
        });
        if (last) {
          const interval =
            typeof input.minIntervalMs === 'function'
              ? input.minIntervalMs(source)
              : input.minIntervalMs;
          const allowedAt = new Date(last.createdAt.getTime() + interval);
          if (allowedAt.getTime() > now.getTime()) {
            throw new ManualSyncError('RATE_LIMITED', allowedAt);
          }
        }
        await this.deps.queue.requestFullSync(source.id, MANUAL_SYNC_REASON);
        await prisma.auditEvent.create({
          data: {
            actorUserId: input.actorUserId,
            action: input.action,
            result: 'success',
            targetType: 'source',
            targetId: source.id,
            createdAt: now,
            metadata: {
              supplierId: source.supplierId,
              ...(input.reason ? { reason: input.reason } : {}),
            } as Prisma.InputJsonObject,
          },
        });
        return { outcome: 'QUEUED', requestedAt: now };
      },
    );
  }
}
