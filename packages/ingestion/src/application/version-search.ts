import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@dentsupply/db';
import { QUERY_MAX_LENGTH, isValidQueryText } from '@dentsupply/search';
import {
  TransientIngestionError,
  newReferenceCode,
} from '../domain/failures.js';
import {
  MAX_PROCESSING_ATTEMPTS,
  PROCESSING_TIMEOUT_MS,
} from '../domain/limits.js';
import { toJson } from './mappers.js';
import type { IngestionLogger } from './processing.js';

type Tx = Prisma.TransactionClient;

/** The part of the catalog search the version search needs. */
export interface OfferSearchEngine {
  run(
    text: string,
    filters: undefined,
    page: number,
  ): Promise<{ total: number }>;
}

export type ItemSearchOutcome = 'RESULTS' | 'NO_RESULTS' | 'NOT_SEARCHABLE';

export interface ItemSearchResult {
  outcome: ItemSearchOutcome;
  total: number;
  query: { text: string; by: 'CODE' | 'DESCRIPTION' } | null;
  view: unknown;
  searchedAt: string;
}

/**
 * Queues the offer search of a version (HU-021) in the caller's transaction:
 * the version goes back to PENDING with a fresh request in the outbox.
 *  - UNFINISHED: only items that are not DONE (failed or pending) are searched
 *    again; finished ones keep their results.
 *  - ALL: every item is searched again on today's catalog ("actualizar").
 */
export async function queueVersionSearch(
  tx: Tx,
  versionId: string,
  mode: 'ALL' | 'UNFINISHED',
): Promise<string> {
  const request = await tx.versionSearchRequest.create({ data: { versionId } });
  await tx.productListVersionItem.updateMany({
    where:
      mode === 'ALL'
        ? { versionId }
        : { versionId, searchStatus: { not: 'DONE' } },
    data: { searchStatus: 'PENDING' },
  });
  await tx.productListVersion.update({
    where: { id: versionId },
    data: {
      searchStatus: 'PENDING',
      searchActiveRequestId: request.id,
      searchToken: null,
      searchStartedAt: null,
      searchAttempts: 0,
      searchFailureReference: null,
    },
  });
  return request.id;
}

/** Database outbox behind the `ingestion.search-version` job. */
export class VersionSearchOutbox {
  constructor(private readonly prisma: PrismaClient) {}

  async drain(
    enqueue: (request: { id: string; versionId: string }) => Promise<void>,
    now: Date = new Date(),
  ): Promise<number> {
    const waiting = await this.prisma.versionSearchRequest.findMany({
      where: { enqueuedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 100,
    });
    let handed = 0;
    for (const request of waiting) {
      await enqueue({ id: request.id, versionId: request.versionId });
      await this.prisma.versionSearchRequest.updateMany({
        where: { id: request.id, enqueuedAt: null },
        data: { enqueuedAt: now },
      });
      handed += 1;
    }
    await this.prisma.versionSearchRequest.deleteMany({
      where: { enqueuedAt: { lt: new Date(now.getTime() - 24 * 3_600_000) } },
    });
    return handed;
  }
}

export type VersionSearchOutcome =
  | { status: 'skipped' }
  | { status: 'superseded' }
  | {
      status: 'finished';
      version: 'DONE' | 'PARTIAL' | 'FAILED';
      done: number;
      failed: number;
    };

export interface VersionSearchDeps {
  prisma: PrismaClient;
  engine: OfferSearchEngine;
  now?: () => Date;
  timeoutMs?: number;
  concurrency?: number;
  logger?: IngestionLogger;
}

/**
 * Searches the offers of every item of a confirmed version (HU-021), in the
 * worker. Like list processing it is idempotent and token-guarded: only the
 * holder of the version's current token may write, so a duplicate delivery, a
 * stale run or a deleted list writes nothing.
 *
 * Results are never invented: an item is DONE only when its search ran (a
 * search that finds nothing is a real "no results"); an item whose search
 * failed stays PENDING while retries remain and ends FAILED after them. A
 * partial failure keeps what succeeded.
 */
export class VersionSearchService {
  private readonly now: () => Date;
  private readonly timeoutMs: number;
  private readonly concurrency: number;

  constructor(private readonly deps: VersionSearchDeps) {
    this.now = deps.now ?? (() => new Date());
    this.timeoutMs = deps.timeoutMs ?? PROCESSING_TIMEOUT_MS;
    this.concurrency = deps.concurrency ?? 5;
  }

  async process(
    requestId: string,
    info: { attempt: number; maxAttempts: number } = {
      attempt: 1,
      maxAttempts: MAX_PROCESSING_ATTEMPTS,
    },
  ): Promise<VersionSearchOutcome> {
    const claim = await this.claim(requestId);
    if (!claim) return { status: 'skipped' };
    const { versionId, token, startedAt } = claim;
    const deadline = startedAt.getTime() + this.timeoutMs;

    const pending = await this.deps.prisma.productListVersionItem.findMany({
      where: { versionId, searchStatus: 'PENDING' },
      orderBy: { position: 'asc' },
      select: { id: true, description: true, code: true },
    });

    let lost = false;
    let errored = 0;
    let timedOut = false;
    let next = 0;
    const worker = async () => {
      while (!lost && next < pending.length) {
        if (this.now().getTime() > deadline) {
          timedOut = true;
          return;
        }
        const item = pending[next++] as (typeof pending)[number];
        let result: ItemSearchResult;
        try {
          result = await this.searchItem(item);
        } catch (error) {
          errored += 1;
          this.deps.logger?.warn({
            event: 'ingestion.version_item_search_failed',
            versionId,
            errorName: error instanceof Error ? error.name : 'unknown',
          });
          continue;
        }
        const written =
          await this.deps.prisma.productListVersionItem.updateMany({
            where: {
              id: item.id,
              searchStatus: 'PENDING',
              version: { searchToken: token },
            },
            data: {
              search: toJson(result),
              searchedAt: new Date(result.searchedAt),
              searchStatus: 'DONE',
            },
          });
        if (written.count === 0) lost = true;
      }
    };
    await Promise.all(
      Array.from(
        { length: Math.min(this.concurrency, Math.max(pending.length, 1)) },
        worker,
      ),
    );
    if (lost) return { status: 'superseded' };

    const unfinished = errored > 0 || timedOut;
    if (unfinished && !timedOut && info.attempt < info.maxAttempts) {
      // BullMQ retries with backoff; only the PENDING items run again.
      throw new TransientIngestionError('item searches failed');
    }
    return this.finish(claim, unfinished);
  }

  private claim(requestId: string) {
    return this.deps.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        { id: string; searchStartedAt: Date | null }[]
      >`SELECT "id", "searchStartedAt" FROM "product_list_versions"
          WHERE "searchActiveRequestId" = ${requestId}::uuid
            AND "searchStatus" IN ('PENDING', 'RUNNING')
          FOR UPDATE`;
      const row = rows[0];
      if (!row) return null;
      const token = randomUUID();
      const startedAt = row.searchStartedAt ?? this.now();
      await tx.productListVersion.update({
        where: { id: row.id },
        data: {
          searchStatus: 'RUNNING',
          searchToken: token,
          searchStartedAt: startedAt,
          searchAttempts: { increment: 1 },
        },
      });
      return { versionId: row.id, token, startedAt };
    });
  }

  /** Ends the run: leftovers become FAILED and the version gets its status. */
  private async finish(
    claim: { versionId: string; token: string },
    unfinished: boolean,
  ): Promise<VersionSearchOutcome> {
    const { versionId, token } = claim;
    return this.deps.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "product_list_versions"
          WHERE "id" = ${versionId}::uuid AND "searchToken" = ${token}::uuid
          FOR UPDATE`;
      if (locked.length === 0) return { status: 'superseded' } as const;
      if (unfinished) {
        await tx.productListVersionItem.updateMany({
          where: { versionId, searchStatus: 'PENDING' },
          data: { searchStatus: 'FAILED' },
        });
      }
      const [done, failed] = await Promise.all([
        tx.productListVersionItem.count({
          where: { versionId, searchStatus: 'DONE' },
        }),
        tx.productListVersionItem.count({
          where: { versionId, searchStatus: { not: 'DONE' } },
        }),
      ]);
      const version = failed === 0 ? 'DONE' : done > 0 ? 'PARTIAL' : 'FAILED';
      await tx.productListVersion.update({
        where: { id: versionId },
        data: {
          searchStatus: version,
          searchActiveRequestId: null,
          searchToken: null,
          ...(version === 'FAILED'
            ? { searchFailureReference: newReferenceCode() }
            : { searchedAt: this.now() }),
        },
      });
      return { status: 'finished', version, done, failed } as const;
    });
  }

  /**
   * The code, when the item has one, is the strongest signal; the description
   * is the fallback. An engine error propagates: it is never turned into a
   * result.
   */
  private async searchItem(item: {
    description: string;
    code: string | null;
  }): Promise<ItemSearchResult> {
    const searchedAt = this.now().toISOString();
    const attempts: { text: string; by: 'CODE' | 'DESCRIPTION' }[] = [];
    if (item.code) {
      attempts.push({ text: item.code.slice(0, QUERY_MAX_LENGTH), by: 'CODE' });
    }
    attempts.push({
      text: item.description.trim().slice(0, QUERY_MAX_LENGTH),
      by: 'DESCRIPTION',
    });
    let last: { text: string; by: 'CODE' | 'DESCRIPTION' } | null = null;
    let lastView: unknown = null;
    for (const attempt of attempts) {
      if (!isValidQueryText(attempt.text)) continue;
      const view = await this.deps.engine.run(attempt.text, undefined, 1);
      last = attempt;
      lastView = view;
      if (view.total > 0) {
        return {
          outcome: 'RESULTS',
          total: view.total,
          query: attempt,
          view,
          searchedAt,
        };
      }
    }
    return {
      outcome: last ? 'NO_RESULTS' : 'NOT_SEARCHABLE',
      total: 0,
      query: last,
      view: lastView,
      searchedAt,
    };
  }
}
