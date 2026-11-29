import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@dentsupply/db';
import {
  IngestionFailure,
  ProcessingCancelled,
  TransientIngestionError,
  newReferenceCode,
  type FailureCode,
} from '../domain/failures.js';
import type { ListFileFormat } from '../domain/file-format.js';
import type { ExtractionResult } from '../domain/item.js';
import {
  MAX_PROCESSING_ATTEMPTS,
  PROCESSING_TIMEOUT_MS,
} from '../domain/limits.js';
import { extractList, type ExtractorDeps } from '../extractors/extract.js';
import {
  ObjectNotFoundError,
  type ExtractionContext,
  type ObjectStorage,
} from '../ports/index.js';
import { extractedItemRow, toJson } from './mappers.js';

export interface IngestionLogger {
  info(object: Record<string, unknown>, message?: string): void;
  warn(object: Record<string, unknown>, message?: string): void;
  error(object: Record<string, unknown>, message?: string): void;
}

const silent: IngestionLogger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

export interface ProcessingServiceDeps {
  prisma: PrismaClient;
  storage: ObjectStorage;
  extractor: ExtractorDeps;
  now?: () => Date;
  /** Overall deadline of one processing (HU-017: 10 minutes). */
  timeoutMs?: number;
  logger?: IngestionLogger;
}

export interface AttemptInfo {
  /** 1-based number of this attempt. */
  attempt: number;
  maxAttempts: number;
}

export type ProcessOutcome =
  | { status: 'skipped' }
  | { status: 'completed'; itemCount: number; warningCount: number }
  | { status: 'failed'; code: FailureCode; reference: string }
  /** The list was deleted while it ran: nothing was written. */
  | { status: 'cancelled' }
  /** Another run took over the list: nothing was written. */
  | { status: 'superseded' };

interface Claim {
  listId: string;
  token: string;
  format: ListFileFormat;
  storageKey: string;
  startedAt: Date;
}

const isTimeout = (error: unknown): boolean =>
  error instanceof Error &&
  (error.name === 'TimeoutError' || error.name === 'AbortError');

/**
 * Runs the processing of one list (HU-017, HU-018, HU-023). It is the use case
 * of the worker's `ingestion.process-list` job and is safe to run more than
 * once for the same request:
 *
 *  - it claims the list with a fresh token; only the holder of the current
 *    token may write, so a duplicate, a stale run or a run on a deleted list
 *    writes nothing;
 *  - the result replaces the EXTRACTED items in one transaction (manual items
 *    are kept), so repeating it never duplicates items;
 *  - a failure never touches what the owner already saved: items are only
 *    replaced when a run completes.
 */
export class ListProcessingService {
  private readonly now: () => Date;
  private readonly timeoutMs: number;
  private readonly logger: IngestionLogger;

  constructor(private readonly deps: ProcessingServiceDeps) {
    this.now = deps.now ?? (() => new Date());
    this.timeoutMs = deps.timeoutMs ?? PROCESSING_TIMEOUT_MS;
    this.logger = deps.logger ?? silent;
  }

  async process(
    requestId: string,
    info: AttemptInfo = { attempt: 1, maxAttempts: MAX_PROCESSING_ATTEMPTS },
  ): Promise<ProcessOutcome> {
    const claim = await this.claim(requestId);
    if (!claim) return { status: 'skipped' };

    const remaining =
      this.timeoutMs - (this.now().getTime() - claim.startedAt.getTime());
    if (remaining <= 0) return this.fail(claim, 'PROCESSING_TIMEOUT');
    const signal = AbortSignal.timeout(remaining);

    const ctx: ExtractionContext = {
      signal,
      checkpoint: async (progress) => {
        signal.throwIfAborted();
        const touched = await this.deps.prisma.productList.updateMany({
          where: {
            id: claim.listId,
            processingToken: claim.token,
            status: 'PROCESSING',
          },
          data: progress
            ? {
                progressDone: progress.done,
                progressTotal: progress.total,
                progressUnit: progress.unit,
              }
            : {},
        });
        if (touched.count === 0) throw new ProcessingCancelled();
      },
    };

    try {
      const bytes = await this.read(claim.storageKey);
      const result = await extractList(
        { format: claim.format, bytes },
        this.deps.extractor,
        ctx,
      );
      return await this.complete(claim, result);
    } catch (error) {
      return this.handleError(claim, error, info);
    }
  }

  private async read(key: string): Promise<Uint8Array> {
    try {
      return await this.deps.storage.get(key);
    } catch (error) {
      if (error instanceof ObjectNotFoundError) {
        throw new IngestionFailure('FILE_UNREADABLE', 'original file missing');
      }
      throw error;
    }
  }

  private async handleError(
    claim: Claim,
    error: unknown,
    info: AttemptInfo,
  ): Promise<ProcessOutcome> {
    if (error instanceof ProcessingCancelled) {
      this.logger.info({ event: 'ingestion.cancelled', listId: claim.listId });
      return { status: 'cancelled' };
    }
    if (isTimeout(error)) return this.fail(claim, 'PROCESSING_TIMEOUT');
    if (error instanceof IngestionFailure) {
      return this.fail(claim, error.code, error.message);
    }
    if (error instanceof TransientIngestionError) {
      if (info.attempt < info.maxAttempts) {
        this.logger.warn({
          event: 'ingestion.transient_error',
          listId: claim.listId,
          attempt: info.attempt,
        });
        // BullMQ retries with backoff; the list stays PROCESSING meanwhile.
        throw error;
      }
      return this.fail(claim, 'STORAGE_UNAVAILABLE', error.message);
    }
    // Anything else is a reader failure: the owner gets a reference, never the
    // technical message.
    return this.fail(
      claim,
      'FILE_UNREADABLE',
      error instanceof Error ? error.name : 'unknown',
    );
  }

  private claim(requestId: string): Promise<Claim | null> {
    return this.deps.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<
        {
          id: string;
          format: ListFileFormat;
          storageKey: string;
          processingStartedAt: Date | null;
        }[]
      >`SELECT "id", "format"::text AS "format", "storageKey", "processingStartedAt"
          FROM "product_lists"
          WHERE "activeRequestId" = ${requestId}::uuid
            AND "status" IN ('UPLOADED', 'PROCESSING')
          FOR UPDATE`;
      const row = rows[0];
      if (!row) return null;
      const token = randomUUID();
      const now = this.now();
      const startedAt = row.processingStartedAt ?? now;
      await tx.productList.update({
        where: { id: row.id },
        data: {
          status: 'PROCESSING',
          processingToken: token,
          processingStartedAt: startedAt,
          attempts: { increment: 1 },
          updatedAt: now,
        },
      });
      return {
        listId: row.id,
        token,
        format: row.format,
        storageKey: row.storageKey,
        startedAt,
      };
    });
  }

  /** Writes a successful result if (and only if) this run still owns the list. */
  private complete(
    claim: Claim,
    result: ExtractionResult,
  ): Promise<ProcessOutcome> {
    return this.deps.prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT "id" FROM "product_lists"
          WHERE "id" = ${claim.listId}::uuid
            AND "processingToken" = ${claim.token}::uuid
            AND "status" = 'PROCESSING'
          FOR UPDATE`;
      if (locked.length === 0) {
        const exists = await tx.productList.findUnique({
          where: { id: claim.listId },
          select: { id: true },
        });
        return { status: exists ? 'superseded' : 'cancelled' } as const;
      }
      const now = this.now();
      await tx.productListItem.deleteMany({
        where: { listId: claim.listId, source: 'EXTRACTED' },
      });
      await tx.productListWarning.deleteMany({
        where: { listId: claim.listId },
      });
      await tx.productListItem.createMany({
        data: result.items.map((item, index) =>
          extractedItemRow(claim.listId, index + 1, item),
        ),
      });
      // Items added by hand survive a re-extraction, after the extracted ones.
      const manual = await tx.productListItem.findMany({
        where: { listId: claim.listId, source: 'MANUAL' },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
        select: { id: true },
      });
      for (const [index, item] of manual.entries()) {
        await tx.productListItem.update({
          where: { id: item.id },
          data: { position: result.items.length + index + 1 },
        });
      }
      if (result.warnings.length > 0) {
        await tx.productListWarning.createMany({
          data: result.warnings.map((warning) => ({
            listId: claim.listId,
            code: warning.code,
            page: warning.page,
          })),
        });
      }
      await tx.productList.update({
        where: { id: claim.listId },
        data: {
          status: 'READY_FOR_REVIEW',
          activeRequestId: null,
          processingToken: null,
          progressDone: null,
          progressTotal: null,
          progressUnit: null,
          failureCode: null,
          failureReference: null,
          notices: toJson(result.notices),
          updatedAt: now,
        },
      });
      this.logger.info({
        event: 'ingestion.completed',
        listId: claim.listId,
        itemCount: result.items.length,
        warningCount: result.warnings.length,
      });
      return {
        status: 'completed',
        itemCount: result.items.length,
        warningCount: result.warnings.length,
      } as const;
    });
  }

  /** Marks the list FAILED if this run still owns it. The file is kept. */
  private async fail(
    claim: Claim,
    code: FailureCode,
    detail?: string,
  ): Promise<ProcessOutcome> {
    const reference = newReferenceCode();
    const updated = await this.deps.prisma.productList.updateMany({
      where: {
        id: claim.listId,
        processingToken: claim.token,
        status: 'PROCESSING',
      },
      data: {
        status: 'FAILED',
        failureCode: code,
        failureReference: reference,
        activeRequestId: null,
        processingToken: null,
        progressDone: null,
        progressTotal: null,
        progressUnit: null,
        updatedAt: this.now(),
      },
    });
    if (updated.count === 0) {
      const exists = await this.deps.prisma.productList.findUnique({
        where: { id: claim.listId },
        select: { id: true },
      });
      return { status: exists ? 'superseded' : 'cancelled' };
    }
    // Internal detail goes to the log with the reference, never to the owner.
    this.logger.warn({
      event: 'ingestion.failed',
      listId: claim.listId,
      code,
      reference,
      detail,
    });
    return { status: 'failed', code, reference };
  }
}
