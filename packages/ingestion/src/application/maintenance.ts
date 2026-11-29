import type { PrismaClient } from '@dentsupply/db';
import { newReferenceCode } from '../domain/failures.js';
import { PROCESSING_TIMEOUT_MS } from '../domain/limits.js';
import type { ObjectStorage } from '../ports/index.js';
import type { IngestionLogger } from './processing.js';

export interface SweepResult {
  timedOut: number;
  /** Version searches that ran for more than 10 minutes and were closed. */
  searchTimedOut: number;
  filesDeleted: number;
}

/**
 * Periodic housekeeping of the ingestion worker:
 *  - a list that has been PROCESSING for more than 10 minutes (a run that
 *    hung or a worker that died) becomes FAILED, recoverable by the owner
 *    (HU-017). Clearing the token stops the zombie run from writing later;
 *  - files of deleted lists that could not be removed right away are retried
 *    until they are gone (HU-016).
 */
export class ListMaintenance {
  constructor(
    private readonly deps: {
      prisma: PrismaClient;
      storage: ObjectStorage;
      timeoutMs?: number;
      logger?: IngestionLogger;
    },
  ) {}

  async sweep(now: Date = new Date()): Promise<SweepResult> {
    const timeout = this.deps.timeoutMs ?? PROCESSING_TIMEOUT_MS;
    const stale = await this.deps.prisma.productList.findMany({
      where: {
        status: 'PROCESSING',
        processingStartedAt: { lt: new Date(now.getTime() - timeout) },
      },
      select: { id: true },
    });
    let timedOut = 0;
    for (const { id } of stale) {
      const updated = await this.deps.prisma.productList.updateMany({
        where: {
          id,
          status: 'PROCESSING',
          processingStartedAt: { lt: new Date(now.getTime() - timeout) },
        },
        data: {
          status: 'FAILED',
          failureCode: 'PROCESSING_TIMEOUT',
          failureReference: newReferenceCode(),
          activeRequestId: null,
          processingToken: null,
          progressDone: null,
          progressTotal: null,
          progressUnit: null,
          updatedAt: now,
        },
      });
      timedOut += updated.count;
    }

    // A version search stuck RUNNING (worker died): the items still pending
    // become FAILED (never "no results") and the owner can refresh them.
    const staleSearches = await this.deps.prisma.productListVersion.findMany({
      where: {
        searchStatus: 'RUNNING',
        searchStartedAt: { lt: new Date(now.getTime() - timeout) },
      },
      select: { id: true },
    });
    let searchTimedOut = 0;
    for (const { id } of staleSearches) {
      const closed = await this.deps.prisma.$transaction(async (tx) => {
        const locked = await tx.$queryRaw<{ id: string }[]>`
          SELECT "id" FROM "product_list_versions"
            WHERE "id" = ${id}::uuid AND "searchStatus" = 'RUNNING'
            FOR UPDATE`;
        if (locked.length === 0) return false;
        await tx.productListVersionItem.updateMany({
          where: { versionId: id, searchStatus: 'PENDING' },
          data: { searchStatus: 'FAILED' },
        });
        const done = await tx.productListVersionItem.count({
          where: { versionId: id, searchStatus: 'DONE' },
        });
        const failed = await tx.productListVersionItem.count({
          where: { versionId: id, searchStatus: { not: 'DONE' } },
        });
        await tx.productListVersion.update({
          where: { id },
          data: {
            searchStatus:
              failed === 0 ? 'DONE' : done > 0 ? 'PARTIAL' : 'FAILED',
            searchActiveRequestId: null,
            searchToken: null,
            ...(done === 0
              ? { searchFailureReference: newReferenceCode() }
              : {}),
          },
        });
        return true;
      });
      if (closed) searchTimedOut += 1;
    }

    let filesDeleted = 0;
    const pending = await this.deps.prisma.storageDeletion.findMany({
      orderBy: { createdAt: 'asc' },
      take: 100,
    });
    for (const entry of pending) {
      try {
        await this.deps.storage.delete(entry.key);
        await this.deps.prisma.storageDeletion.deleteMany({
          where: { id: entry.id },
        });
        filesDeleted += 1;
      } catch {
        await this.deps.prisma.storageDeletion.updateMany({
          where: { id: entry.id },
          data: { attempts: { increment: 1 } },
        });
        this.deps.logger?.warn({
          event: 'ingestion.file_delete_retry',
          attempts: entry.attempts + 1,
        });
      }
    }
    return { timedOut, searchTimedOut, filesDeleted };
  }
}
