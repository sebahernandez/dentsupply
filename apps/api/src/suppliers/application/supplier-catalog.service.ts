import { Inject, Injectable } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@dentsupply/db';
import { openReviewReasons } from '@dentsupply/catalog';
import { PRISMA } from '../../database.module.js';
import { notFound } from './supplier-errors.js';

export const CATALOG_PAGE_SIZE = 50;

/** The state of a publication as the supplier sees it (HU-053). */
export type PublicationState = 'CURRENT' | 'NOT_CURRENT' | 'IN_REVIEW';
export type Classification = 'LINKED' | 'UNCLASSIFIED' | 'IN_REVIEW';

export interface CatalogQuery {
  page: number;
  state?: PublicationState;
  sourceId?: string;
  q?: string;
}

export interface CatalogItemDto {
  id: string;
  title: string | null;
  code: string | null;
  brand: string | null;
  /** Exactly as the source declares it; null = "Precio por consultar". */
  price: string | null;
  currency: string | null;
  taxStatus: 'INCLUDED' | 'EXCLUDED' | 'UNKNOWN';
  stock: {
    state: string;
    /** Exact quantity: the supplier's own data, never shown to professionals. */
    quantity: string | null;
    reported: string | null;
  };
  source: { id: string; name: string };
  lastVerifiedAt: string | null;
  state: PublicationState;
  classification: Classification;
  /** Spanish copy for the data the source did not give: never invented. */
  notes: {
    price: string | null;
    stock: string | null;
    classification: string | null;
  };
}

const NOT_CURRENT_STATUSES = [
  'NOT_CURRENT',
  'MISSING_AT_SOURCE',
  'INVALID',
] as const;

/**
 * The supplier's own catalog (HU-053): every publication of every source of
 * the supplier, read only. All queries filter by `supplierId` taken from the
 * authorized membership, never from the client.
 *
 * States are mutually exclusive: NOT_CURRENT (any status but ACTIVE), IN_REVIEW
 * (ACTIVE with an open normalization or matching review) and CURRENT (the
 * rest). Reports made by professionals are NOT considered: nothing derived
 * from their activity reaches a supplier (HU-060).
 */
@Injectable()
export class SupplierCatalogService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  /** Ids of ACTIVE publications with an open review reason. */
  private async inReviewIds(supplierId: string): Promise<string[]> {
    const rows = await this.prisma.publication.findMany({
      where: {
        supplierId,
        status: 'ACTIVE',
        OR: [
          { needsReview: { isEmpty: false } },
          { matchState: { is: { reasons: { isEmpty: false } } } },
        ],
      },
      select: {
        id: true,
        needsReview: true,
        reviewResolved: true,
        unitsPerPack: true,
        overrideUnitsPerPack: true,
        matchState: { select: { reasons: true } },
      },
    });
    return rows
      .filter(
        (row) =>
          openReviewReasons({
            needsReview: row.needsReview as never,
            resolved: row.reviewResolved as never,
            unitsPerPack: row.overrideUnitsPerPack ?? row.unitsPerPack,
            matchReasons: row.matchState?.reasons ?? [],
            openReports: 0,
          }).length > 0,
      )
      .map((row) => row.id);
  }

  /** Counts for the panel overview: current, not current and in review. */
  async counts(
    supplierId: string,
  ): Promise<{ current: number; notCurrent: number; inReview: number }> {
    const [active, notCurrent, review] = await Promise.all([
      this.prisma.publication.count({
        where: { supplierId, status: 'ACTIVE' },
      }),
      this.prisma.publication.count({
        where: { supplierId, status: { in: [...NOT_CURRENT_STATUSES] } },
      }),
      this.inReviewIds(supplierId),
    ]);
    return {
      current: active - review.length,
      notCurrent,
      inReview: review.length,
    };
  }

  async list(supplierId: string, query: CatalogQuery) {
    const inReview = await this.inReviewIds(supplierId);
    const where: Prisma.PublicationWhereInput = { supplierId };
    if (query.state === 'NOT_CURRENT') {
      where.status = { in: [...NOT_CURRENT_STATUSES] };
    } else if (query.state === 'IN_REVIEW') {
      where.status = 'ACTIVE';
      where.id = { in: inReview };
    } else if (query.state === 'CURRENT') {
      where.status = 'ACTIVE';
      where.id = { notIn: inReview };
    }
    if (query.sourceId) where.sourceId = query.sourceId;
    const text = query.q?.trim();
    if (text) {
      where.OR = [
        { title: { contains: text, mode: 'insensitive' } },
        { sku: { contains: text, mode: 'insensitive' } },
        { manufacturerCode: { contains: text, mode: 'insensitive' } },
        { gtin: { contains: text, mode: 'insensitive' } },
      ];
    }
    const [total, rows] = await Promise.all([
      this.prisma.publication.count({ where }),
      this.prisma.publication.findMany({
        where,
        orderBy: [{ title: 'asc' }, { id: 'asc' }],
        skip: (query.page - 1) * CATALOG_PAGE_SIZE,
        take: CATALOG_PAGE_SIZE,
        include: {
          offer: true,
          brand: { select: { name: true } },
          source: { select: { id: true, name: true } },
          matchLinks: {
            where: { validTo: null },
            select: { variantId: true, level: true },
          },
        },
      }),
    ]);
    const review = new Set(inReview);
    return {
      page: query.page,
      pageSize: CATALOG_PAGE_SIZE,
      total,
      totalPages: Math.max(1, Math.ceil(total / CATALOG_PAGE_SIZE)),
      items: rows.map((row): CatalogItemDto => {
        const state: PublicationState =
          row.status !== 'ACTIVE'
            ? 'NOT_CURRENT'
            : review.has(row.id)
              ? 'IN_REVIEW'
              : 'CURRENT';
        const linked = row.matchLinks.some(
          (link) => link.variantId !== null && link.level !== null,
        );
        const classification: Classification = review.has(row.id)
          ? 'IN_REVIEW'
          : linked
            ? 'LINKED'
            : 'UNCLASSIFIED';
        const offer = row.offer;
        const stockState = offer?.stockState ?? 'UNKNOWN';
        return {
          id: row.id,
          title: row.title,
          code: row.sku ?? row.manufacturerCode ?? row.gtin,
          brand: row.brand?.name ?? row.brandRaw,
          price: offer?.price?.toString() ?? null,
          currency: offer?.currency ?? null,
          taxStatus: offer?.taxStatus ?? 'UNKNOWN',
          stock: {
            state: stockState,
            quantity: offer?.stockQuantity?.toString() ?? null,
            reported: offer?.stockReported ?? null,
          },
          source: row.source,
          lastVerifiedAt: offer?.verifiedAt.toISOString() ?? null,
          state,
          classification,
          notes: {
            price: offer?.price == null ? 'Precio por consultar' : null,
            stock: stockState === 'UNKNOWN' ? 'Stock desconocido' : null,
            classification:
              classification === 'UNCLASSIFIED' ? 'sin clasificar' : null,
          },
        };
      }),
    };
  }

  /**
   * Errors of the LAST finished sync of one source (HU-053): status, dates,
   * duration, error codes and the failed items (reference + code). Another
   * supplier's source is a plain 404.
   */
  async syncErrors(supplierId: string, sourceId: string) {
    const source = await this.prisma.source.findFirst({
      where: { id: sourceId, supplierId },
      select: { id: true, name: true, kind: true },
    });
    if (!source) throw notFound();
    const run = await this.prisma.syncRun.findFirst({
      where: { sourceId, status: { not: 'RUNNING' } },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      include: {
        itemErrors: {
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take: 100,
        },
      },
    });
    return {
      source: { id: source.id, name: source.name, kind: source.kind },
      lastSync: run
        ? {
            runId: run.id,
            status: run.status,
            startedAt: run.startedAt.toISOString(),
            finishedAt: run.finishedAt?.toISOString() ?? null,
            durationMs: run.durationMs,
            errorCode: run.errorCode,
            errorCodes: run.errorCodes as Record<string, number>,
            errorCount: run.errors,
            stopReason: run.stopReason,
          }
        : null,
      items: (run?.itemErrors ?? []).map((item) => ({
        ref: item.ref,
        code: item.code,
      })),
      // The run keeps a bounded sample: the count above is the real total.
      itemsListed: run?.itemErrors.length ?? 0,
    };
  }
}
