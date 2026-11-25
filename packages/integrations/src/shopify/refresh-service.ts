import { Prisma, type PrismaClient } from '@dentsupply/db';
import type {
  ExecutionOutcome,
  PrismaCatalogStore,
  SyncExecutor,
} from '@dentsupply/catalog';
import type { ShopifyConnector } from './connector.js';

export interface PendingRefreshRequest {
  id: string;
  sourceId: string;
}

/** Skips the run: nothing to refresh (the source is not active any more). */
export interface RefreshSkipped {
  status: 'SKIPPED';
  reason: string;
}

/**
 * Hands the product refreshes asked by webhooks to the queue (outbox pattern:
 * the API has no queue client). At-least-once: the request id is the job id.
 */
export class ShopifyRefreshOutbox {
  constructor(private readonly prisma: PrismaClient) {}

  async drain(
    enqueue: (request: PendingRefreshRequest) => Promise<void>,
    now: Date = new Date(),
  ): Promise<number> {
    const waiting = await this.prisma.shopifyRefreshRequest.findMany({
      where: { enqueuedAt: null },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: 200,
      select: { id: true, sourceId: true },
    });
    for (const request of waiting) {
      await enqueue(request);
      await this.prisma.shopifyRefreshRequest.updateMany({
        where: { id: request.id, enqueuedAt: null },
        data: { enqueuedAt: now },
      });
    }
    return waiting.length;
  }
}

export interface ShopifyRefreshDeps {
  prisma: PrismaClient;
  store: Pick<PrismaCatalogStore, 'withSourceLock'>;
  executor: Pick<SyncExecutor, 'execute'>;
  connector: ShopifyConnector;
}

/**
 * Refreshes ONE product from the GraphQL API after a webhook (HU-031): the
 * webhook payload is never trusted for data. The read goes through the same
 * executor as a full sync, so a rejected token revokes the source and a
 * transient failure is retried with the same backoff; the run is a PRODUCT
 * run, so it never declares anything missing and does not count for the
 * freshness of the source. Variants the product no longer has (or all of them,
 * when the product was deleted) become MISSING_AT_SOURCE afterwards.
 */
export class ShopifyRefreshService {
  constructor(private readonly deps: ShopifyRefreshDeps) {}

  async refresh(
    requestId: string,
    attempt: { attempt: number; maxAttempts: number },
  ): Promise<ExecutionOutcome | RefreshSkipped> {
    const { prisma, executor, connector } = this.deps;
    const request = await prisma.shopifyRefreshRequest.findUnique({
      where: { id: requestId },
    });
    if (!request) return { status: 'SKIPPED', reason: 'REQUEST_GONE' };
    const row = await prisma.source.findUnique({
      where: { id: request.sourceId },
      include: { supplier: { select: { status: true } } },
    });
    if (!row || row.kind !== 'SHOPIFY' || row.status !== 'ACTIVE') {
      return { status: 'SKIPPED', reason: 'SOURCE_NOT_ACTIVE' };
    }
    const info = {
      id: row.id,
      kind: row.kind,
      name: row.name,
      isPrivateIntegration: row.isPrivateIntegration,
      supplierId: row.supplierId,
      supplierStatus: row.supplier.status,
      status: row.status,
      domain: row.domain,
    };
    const target = {
      kind:
        request.kind === 'INVENTORY_ITEM'
          ? ('INVENTORY_ITEM' as const)
          : ('PRODUCT' as const),
      resourceId: request.resourceId,
    };
    const { feed, raw } = connector.createProductFeed(info, target);
    const outcome = await executor.execute({
      sourceId: row.id,
      feed,
      scope: 'PRODUCT',
      ...attempt,
    });
    if (outcome.status === 'COMPLETED' && raw.result.productId !== null) {
      await this.markRemovedVariants(
        row.id,
        raw.result.productId,
        raw.result.seenVariantIds,
      );
    }
    return outcome;
  }

  /** ACTIVE variants of the product that the API no longer returns. */
  private async markRemovedVariants(
    sourceId: string,
    productId: string,
    seenVariantIds: string[],
  ): Promise<number> {
    const { prisma, store } = this.deps;
    return store.withSourceLock(sourceId, () =>
      prisma.$executeRaw(
        Prisma.sql`UPDATE "publications" p
          SET "status" = 'MISSING_AT_SOURCE'
          WHERE p."sourceId" = ${sourceId}::uuid
            AND p."status" = 'ACTIVE'
            AND p."externalId" <> ALL(${seenVariantIds}::text[])
            AND EXISTS (
              SELECT 1 FROM "publication_versions" v
              WHERE v."publicationId" = p."id"
                AND v."raw" #>> '{product,id}' = ${productId}
            )`,
      ),
    );
  }
}
