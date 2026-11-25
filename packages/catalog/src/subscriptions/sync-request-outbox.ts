import { Prisma, type PrismaClient } from '@dentsupply/db';

/**
 * Reason of the hourly incremental read of a store without webhooks (HU-032).
 * The worker runs a request with this reason as an INCREMENTAL run.
 */
export const INCREMENTAL_SYNC_REASON = 'SCHEDULED_INCREMENTAL';

/** Asks for a full reconciliation of a source (the worker runs it). */
export interface ReconciliationQueue {
  requestFullSync(sourceId: string, reason: string): Promise<void>;
  /** Asks for an incremental read (only what changed since the last run). */
  requestIncrementalSync?(sourceId: string): Promise<void>;
}

export interface PendingSyncRequest {
  id: string;
  sourceId: string;
  reason: string;
}

/**
 * Database outbox behind ReconciliationQueue. The API has no queue client:
 * it records the request here and the worker drains it into the
 * `catalog.sync-run` queue. A source with a request still waiting is not
 * asked twice (partial unique index).
 */
export class SyncRequestOutbox implements ReconciliationQueue {
  constructor(private readonly prisma: PrismaClient) {}

  async requestFullSync(sourceId: string, reason: string): Promise<void> {
    // A waiting incremental request is upgraded: a full reconciliation must
    // never be lost behind it.
    await this.prisma.$executeRaw(
      Prisma.sql`INSERT INTO "sync_requests" ("id", "sourceId", "reason")
        VALUES (gen_random_uuid(), ${sourceId}::uuid, ${reason})
        ON CONFLICT ("sourceId") WHERE "enqueuedAt" IS NULL
        DO UPDATE SET "reason" = EXCLUDED."reason"
        WHERE "sync_requests"."reason" = ${INCREMENTAL_SYNC_REASON}
          AND EXCLUDED."reason" <> ${INCREMENTAL_SYNC_REASON}`,
    );
  }

  async requestIncrementalSync(sourceId: string): Promise<void> {
    await this.prisma.$executeRaw(
      Prisma.sql`INSERT INTO "sync_requests" ("id", "sourceId", "reason")
        VALUES (gen_random_uuid(), ${sourceId}::uuid, ${INCREMENTAL_SYNC_REASON})
        ON CONFLICT ("sourceId") WHERE "enqueuedAt" IS NULL DO NOTHING`,
    );
  }

  /**
   * Hands every waiting request to `enqueue` (oldest first) and marks it done.
   * Delivery is at-least-once: `enqueue` must be idempotent per request id
   * (the worker uses it as the job id).
   */
  async drain(
    enqueue: (request: PendingSyncRequest) => Promise<void>,
    now: Date = new Date(),
  ): Promise<number> {
    const waiting = await this.prisma.syncRequest.findMany({
      where: { enqueuedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 100,
    });
    let handed = 0;
    for (const request of waiting) {
      await enqueue({
        id: request.id,
        sourceId: request.sourceId,
        reason: request.reason,
      });
      await this.prisma.syncRequest.updateMany({
        where: { id: request.id, enqueuedAt: null },
        data: { enqueuedAt: now },
      });
      handed += 1;
    }
    return handed;
  }
}
