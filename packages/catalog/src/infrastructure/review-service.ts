import { Prisma, type PrismaClient } from '@dentsupply/db';
import type { VariantAttributeValue } from '../domain/attributes.js';
import {
  deriveStockPresentation,
  isStale,
  type LatestRun,
  type StockPresentation,
} from '../domain/freshness.js';
import { effectiveNormalization } from '../domain/normalizer.js';
import { MATCHING_RULES_VERSION } from '../domain/matcher.js';
import {
  ReviewError,
  openReviewReasons,
  parseComment,
  parseNormalizationCorrection,
  parseReason,
} from '../domain/review-policy.js';
import type {
  BaseUnit,
  JsonValue,
  LinkOrigin,
  MatchLevel,
  ReviewReason,
} from '../domain/types.js';
import { systemClock, type Clock } from '../application/ports.js';
import { lockPublicationRow } from './advisory-lock.js';
import type { MatchingService } from './matching-service.js';

export const REVIEW_REASON_LABELS: Record<ReviewReason, string> = {
  UNKNOWN_PACK_SIZE: 'Envase desconocido',
  AMBIGUOUS_PRESENTATION: 'Presentación ambigua',
  AMBIGUOUS_PRICE: 'Precio ambiguo',
  IDENTIFIER_CONFLICT: 'Identificador en conflicto',
  TIE: 'Empate entre candidatas',
  USER_REPORTED: 'Reportada por un usuario',
};

export interface LinkSummary {
  variantKey: string | null;
  level: MatchLevel | null;
  origin: LinkOrigin;
}

export interface QueueItem {
  publicationId: string;
  title: string | null;
  sku: string | null;
  brandRaw: string | null;
  status: string;
  supplierName: string;
  sourceName: string;
  firstImportedAt: string;
  reasons: { code: ReviewReason; label: string }[];
  /** How many professionals reported it. Never who. */
  reportCount: number;
  /** Comments of the open reports, without any author information. */
  reportComments: string[];
  currentLink: LinkSummary | null;
}

export interface QueuePage {
  items: QueueItem[];
  nextCursor: string | null;
}

export interface LinkHistoryEntry {
  id: string;
  variant: { id: string; key: string } | null;
  level: MatchLevel | null;
  origin: LinkOrigin;
  evidence: JsonValue;
  rulesVersion: string;
  reason: string | null;
  /** Staff member of a manual decision. Never a reporter. */
  decidedBy: { id: string; name: string } | null;
  validFrom: string;
  validTo: string | null;
}

export interface NormalizationView {
  brandId: string | null;
  packType: string | null;
  unitsPerPack: number | null;
  unitType: string | null;
  contentPerUnit: string | null;
  contentUnit: BaseUnit | null;
}

export interface OfferView {
  /** Exact price per pack as a decimal string; null = "Precio por consultar". */
  price: string | null;
  currency: string | null;
  /** The currency text as declared when it is not a valid ISO code. */
  currencyDeclared: string | null;
  taxStatus: 'INCLUDED' | 'EXCLUDED' | 'UNKNOWN';
  /** Stock exactly as the source reported it. */
  stockReported: string | null;
  /** Availability as declared by the source. */
  stockState: 'IN_STOCK' | 'OUT_OF_STOCK' | 'BACKORDER' | 'UNKNOWN';
  /**
   * Exact quantity. STAFF ONLY (HU-035): the professional-facing search
   * never carries it.
   */
  stockQuantity: string | null;
  inventoryTracked: boolean;
  /** The presentation a professional gets (HU-035), without any quantity. */
  stock: StockPresentation;
  /** Price (and stock) not verified in 72 hours or after a failed sync. */
  stale: boolean;
  /** Null = "to confirm with the supplier". */
  shipping: string | null;
  verifiedAt: string;
  validFrom: string;
}

/** A previous value of the offer (HU-034), newest first. */
export interface PriceHistoryEntry {
  price: string | null;
  currency: string | null;
  taxStatus: 'INCLUDED' | 'EXCLUDED' | 'UNKNOWN';
  stockReported: string | null;
  stockState: 'IN_STOCK' | 'OUT_OF_STOCK' | 'BACKORDER' | 'UNKNOWN';
  /** Validity period of the value. */
  validFrom: string;
  validTo: string;
}

export interface PublicationReviewDetail {
  publication: {
    id: string;
    title: string | null;
    sku: string | null;
    url: string | null;
    brandRaw: string | null;
    gtin: string | null;
    manufacturerCode: string | null;
    status: string;
    supplierName: string;
    sourceName: string;
    firstImportedAt: string;
    lastSeenAt: string;
  };
  normalization: {
    normalizerVersion: string;
    brandMatch: string;
    automatic: NormalizationView;
    override: NormalizationView;
    effective: NormalizationView;
    /** Brand slugs (readable form of the brand ids above). */
    brand: {
      automatic: string | null;
      override: string | null;
      effective: string | null;
    };
    resolvedReasons: string[];
  };
  /** The current offer exactly as the source declared it; null if none. */
  offer: OfferView | null;
  /** Previous values of the offer: only the staff sees them (HU-034). */
  priceHistory: PriceHistoryEntry[];
  reasons: { code: ReviewReason; label: string }[];
  reports: {
    count: number;
    comments: { comment: string; createdAt: string }[];
  };
  matchState: {
    outcome: string;
    reasons: string[];
    detail: JsonValue;
    rulesVersion: string;
    evaluatedAt: string;
  } | null;
  /** Newest first; the current link has `validTo: null`. */
  links: LinkHistoryEntry[];
  /** The immutable originals, newest first. Render as text, never as HTML. */
  versions: {
    id: string;
    syncRunId: string;
    contentHash: string;
    createdAt: string;
    raw: JsonValue;
    /** Technical origin (HU-037); null for versions stored before 7b. */
    provenance: {
      sourceKind: string | null;
      endpoint: string | null;
      apiVersion: string | null;
      fetchedAt: string | null;
      mapperVersion: string | null;
    };
  }[];
}

export type LinkCorrection =
  | { variantId: string; level: MatchLevel; reason: unknown }
  | { variantId: null; level?: undefined; reason: unknown };

export interface ReviewDeps {
  prisma: PrismaClient;
  matching: MatchingService;
  clock?: Clock;
}

const MAX_QUEUE_PAGE = 100;

const decimalOut = (value: Prisma.Decimal | null): string | null =>
  value === null ? null : value.toFixed();

/**
 * Staff review of catalog data and professional reports (HU-029).
 *
 * - Every correction needs a non-empty reason and is audited, in the same
 *   transaction as the change, with who, when, before, after and why.
 * - Corrections never touch the original content (publication versions): this
 *   service has no code path that writes them (and a trigger forbids it).
 * - Manual links and normalization overrides survive automatic matching and
 *   renormalization until `revert` removes them.
 * - Link history (validFrom/validTo) is never deleted. A saved comparison
 *   (task 09) can therefore store the link ids or the comparison date and stay
 *   unchanged while new searches read the current link.
 * - Reporter identity is stored only for de-duplication and is never returned.
 */
export class ReviewService {
  private readonly prisma: PrismaClient;
  private readonly matching: MatchingService;
  private readonly clock: Clock;

  constructor(deps: ReviewDeps) {
    this.prisma = deps.prisma;
    this.matching = deps.matching;
    this.clock = deps.clock ?? systemClock;
  }

  // ---- queue ----------------------------------------------------------

  async listQueue(
    options: { limit?: number; cursor?: string | null } = {},
  ): Promise<QueuePage> {
    const limit = Math.min(Math.max(options.limit ?? 25, 1), MAX_QUEUE_PAGE);
    const items: QueueItem[] = [];
    let cursor = options.cursor ?? null;
    let more = true;
    while (items.length <= limit && more) {
      const rows = await this.prisma.publication.findMany({
        where: {
          status: { not: 'INVALID' },
          OR: [
            { needsReview: { isEmpty: false } },
            { matchState: { is: { reasons: { isEmpty: false } } } },
            { reports: { some: { resolvedAt: null } } },
          ],
        },
        orderBy: [{ firstImportedAt: 'asc' }, { id: 'asc' }],
        take: limit * 2,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        include: {
          supplier: { select: { name: true } },
          source: { select: { name: true } },
          matchState: true,
          reports: {
            where: { resolvedAt: null },
            orderBy: { createdAt: 'asc' },
          },
          matchLinks: {
            where: { validTo: null },
            include: { variant: { select: { key: true } } },
          },
        },
      });
      more = rows.length === limit * 2;
      for (const row of rows) {
        cursor = row.id;
        const reasons = this.reasonsOf(row);
        if (reasons.length === 0) continue;
        items.push({
          publicationId: row.id,
          title: row.title,
          sku: row.sku,
          brandRaw: row.brandRaw,
          status: row.status,
          supplierName: row.supplier.name,
          sourceName: row.source.name,
          firstImportedAt: row.firstImportedAt.toISOString(),
          reasons: reasons.map((code) => ({
            code,
            label: REVIEW_REASON_LABELS[code],
          })),
          reportCount: row.reports.length,
          reportComments: row.reports.flatMap((r) =>
            r.comment ? [r.comment] : [],
          ),
          currentLink: summarizeLink(row.matchLinks[0] ?? null),
        });
        if (items.length > limit) break;
      }
    }
    const page = items.slice(0, limit);
    const hasMore = items.length > limit;
    return {
      items: page,
      nextCursor: hasMore
        ? (page[page.length - 1]?.publicationId ?? null)
        : null,
    };
  }

  private reasonsOf(row: {
    needsReview: ReviewReason[];
    reviewResolved: ReviewReason[];
    unitsPerPack: number | null;
    overrideUnitsPerPack: number | null;
    matchState: { reasons: ('IDENTIFIER_CONFLICT' | 'TIE')[] } | null;
    reports: unknown[];
  }): ReviewReason[] {
    return openReviewReasons({
      needsReview: row.needsReview as never,
      resolved: row.reviewResolved as never,
      unitsPerPack: row.overrideUnitsPerPack ?? row.unitsPerPack,
      matchReasons: row.matchState?.reasons ?? [],
      openReports: row.reports.length,
    });
  }

  // ---- detail ---------------------------------------------------------

  async getPublication(
    publicationId: string,
  ): Promise<PublicationReviewDetail> {
    const row = await this.prisma.publication.findUnique({
      where: { id: publicationId },
      include: {
        supplier: { select: { name: true } },
        source: { select: { name: true, isPrivateIntegration: true } },
        brand: { select: { slug: true } },
        overrideBrand: { select: { slug: true } },
        offer: { include: { history: { orderBy: { validTo: 'desc' } } } },
        matchState: true,
        reports: { where: { resolvedAt: null }, orderBy: { createdAt: 'asc' } },
        matchLinks: {
          // Current link first even when it shares validFrom (ms) with the
          // link it replaced; then newest first.
          orderBy: [
            { validTo: { sort: 'desc', nulls: 'first' } },
            { validFrom: 'desc' },
          ],
          include: {
            variant: { select: { id: true, key: true } },
            decidedBy: { select: { id: true, name: true } },
          },
        },
        versions: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!row) throw new ReviewError('PUBLICATION_NOT_FOUND');
    const latestRun = await this.latestRun(row.sourceId);
    const isPrivateIntegration = row.source.isPrivateIntegration;
    const now = this.clock.now();
    const view = (n: {
      brandId: string | null;
      packType: string | null;
      unitsPerPack: number | null;
      unitType: string | null;
      contentPerUnit: Prisma.Decimal | null;
      contentUnit: BaseUnit | null;
    }): NormalizationView => ({
      brandId: n.brandId,
      packType: n.packType,
      unitsPerPack: n.unitsPerPack,
      unitType: n.unitType,
      contentPerUnit: decimalOut(n.contentPerUnit),
      contentUnit: n.contentUnit,
    });
    const automatic = view(row);
    const override = view({
      brandId: row.overrideBrandId,
      packType: row.overridePackType,
      unitsPerPack: row.overrideUnitsPerPack,
      unitType: row.overrideUnitType,
      contentPerUnit: row.overrideContentPerUnit,
      contentUnit: row.overrideContentUnit,
    });
    return {
      publication: {
        id: row.id,
        title: row.title,
        sku: row.sku,
        url: row.url,
        brandRaw: row.brandRaw,
        gtin: row.gtin,
        manufacturerCode: row.manufacturerCode,
        status: row.status,
        supplierName: row.supplier.name,
        sourceName: row.source.name,
        firstImportedAt: row.firstImportedAt.toISOString(),
        lastSeenAt: row.lastSeenAt.toISOString(),
      },
      normalization: {
        normalizerVersion: row.normalizerVersion,
        brandMatch: row.brandMatch,
        automatic,
        override,
        effective: effectiveNormalization(automatic, override),
        brand: {
          automatic: row.brand?.slug ?? null,
          override: row.overrideBrand?.slug ?? null,
          effective: row.overrideBrand?.slug ?? row.brand?.slug ?? null,
        },
        resolvedReasons: row.reviewResolved,
      },
      offer: row.offer
        ? {
            price: decimalOut(row.offer.price),
            currency: row.offer.currency,
            currencyDeclared: row.offer.currencyDeclared,
            taxStatus: row.offer.taxStatus,
            stockReported: row.offer.stockReported,
            stockState: row.offer.stockState,
            stockQuantity: decimalOut(row.offer.stockQuantity),
            inventoryTracked: row.offer.inventoryTracked,
            stock: deriveStockPresentation({
              stockState: row.offer.stockState,
              stockQuantity: decimalOut(row.offer.stockQuantity),
              inventoryTracked: row.offer.inventoryTracked,
              isPrivateIntegration,
              verifiedAt: row.offer.verifiedAt,
              latestRun,
              now,
            }),
            stale: isStale(row.offer.verifiedAt, latestRun, now),
            shipping: row.offer.shipping,
            verifiedAt: row.offer.verifiedAt.toISOString(),
            validFrom: row.offer.validFrom.toISOString(),
          }
        : null,
      priceHistory: (row.offer?.history ?? []).map((entry) => ({
        price: decimalOut(entry.price),
        currency: entry.currency,
        taxStatus: entry.taxStatus,
        stockReported: entry.stockReported,
        stockState: entry.stockState,
        validFrom: entry.validFrom.toISOString(),
        validTo: entry.validTo.toISOString(),
      })),
      reasons: this.reasonsOf(row).map((code) => ({
        code,
        label: REVIEW_REASON_LABELS[code],
      })),
      reports: {
        count: row.reports.length,
        comments: row.reports.flatMap((r) =>
          r.comment
            ? [{ comment: r.comment, createdAt: r.createdAt.toISOString() }]
            : [],
        ),
      },
      matchState: row.matchState
        ? {
            outcome: row.matchState.outcome,
            reasons: row.matchState.reasons,
            detail: row.matchState.detail as JsonValue,
            rulesVersion: row.matchState.rulesVersion,
            evaluatedAt: row.matchState.evaluatedAt.toISOString(),
          }
        : null,
      links: row.matchLinks.map((link) => ({
        id: link.id,
        variant: link.variant,
        level: link.level,
        origin: link.origin,
        evidence: link.evidence as JsonValue,
        rulesVersion: link.rulesVersion,
        reason: link.reason,
        decidedBy: link.decidedBy,
        validFrom: link.validFrom.toISOString(),
        validTo: link.validTo?.toISOString() ?? null,
      })),
      versions: row.versions.map((v) => ({
        id: v.id,
        syncRunId: v.syncRunId,
        contentHash: v.contentHash,
        createdAt: v.createdAt.toISOString(),
        raw: v.raw as JsonValue,
        provenance: {
          sourceKind: v.sourceKind,
          endpoint: v.endpoint,
          apiVersion: v.apiVersion,
          fetchedAt: v.fetchedAt?.toISOString() ?? null,
          mapperVersion: v.mapperVersion,
        },
      })),
    };
  }

  /** Latest FINISHED sync run of a source (a RUNNING one proves nothing). */
  private async latestRun(sourceId: string): Promise<LatestRun | undefined> {
    const run = await this.prisma.syncRun.findFirst({
      where: { sourceId, status: { not: 'RUNNING' }, scope: 'FULL' },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      select: { status: true, startedAt: true },
    });
    return run
      ? { status: run.status as LatestRun['status'], startedAt: run.startedAt }
      : undefined;
  }

  /** Active variants a reviewer can pick, optionally filtered by key/line. */
  async listVariants(search?: string): Promise<
    {
      id: string;
      key: string;
      attributes: Record<string, VariantAttributeValue>;
      product: {
        key: string;
        name: string;
        line: string;
        brand: string;
        category: string;
      };
    }[]
  > {
    const term = search?.trim();
    const rows = await this.prisma.canonicalVariant.findMany({
      where: {
        active: true,
        product: { is: { active: true } },
        ...(term
          ? {
              OR: [
                { key: { contains: term, mode: 'insensitive' } },
                {
                  product: {
                    is: { name: { contains: term, mode: 'insensitive' } },
                  },
                },
              ],
            }
          : {}),
      },
      include: { product: { include: { brand: true, category: true } } },
      orderBy: { key: 'asc' },
      take: 200,
    });
    return rows.map((v) => ({
      id: v.id,
      key: v.key,
      attributes: v.attributes as unknown as Record<
        string,
        VariantAttributeValue
      >,
      product: {
        key: v.product.key,
        name: v.product.name,
        line: v.product.productLine,
        brand: v.product.brand.slug,
        category: v.product.category.key,
      },
    }));
  }

  // ---- corrections ----------------------------------------------------

  /**
   * Sets the current link to a variant with a level, or marks the publication
   * as unclassified (`variantId: null`). Closes the previous link, keeps it in
   * the history, resolves the reports and clears matching review reasons.
   */
  async setLink(
    actorUserId: string,
    publicationId: string,
    correction: LinkCorrection,
  ): Promise<PublicationReviewDetail> {
    const reason = parseReason(correction.reason);
    if (
      correction.variantId !== null &&
      correction.level !== 'EXACT' &&
      correction.level !== 'POSSIBLE'
    ) {
      throw new ReviewError(
        'INVALID_CORRECTION',
        'level must be EXACT or POSSIBLE',
      );
    }
    await this.prisma.$transaction(
      async (tx) => {
        if (!(await lockPublicationRow(tx, publicationId))) {
          throw new ReviewError('PUBLICATION_NOT_FOUND');
        }
        const variant =
          correction.variantId === null
            ? null
            : await tx.canonicalVariant.findFirst({
                where: {
                  id: correction.variantId,
                  active: true,
                  product: {
                    is: { active: true, category: { is: { active: true } } },
                  },
                },
                select: { id: true, key: true },
              });
        if (correction.variantId !== null && !variant) {
          throw new ReviewError('VARIANT_NOT_FOUND');
        }
        const now = this.clock.now();
        const current = await tx.publicationMatchLink.findFirst({
          where: { publicationId, validTo: null },
          include: { variant: { select: { key: true } } },
        });
        if (current) {
          await tx.publicationMatchLink.update({
            where: { id: current.id },
            data: { validTo: now },
          });
        }
        const level =
          correction.variantId === null ? null : (correction.level ?? null);
        await tx.publicationMatchLink.create({
          data: {
            publicationId,
            variantId: variant?.id ?? null,
            level,
            origin: 'MANUAL',
            evidence: {
              rule: 'MANUAL',
              decision: variant ? 'LINKED' : 'UNCLASSIFIED',
              rulesVersion: MATCHING_RULES_VERSION,
            },
            rulesVersion: MATCHING_RULES_VERSION,
            reason,
            decidedByUserId: actorUserId,
            validFrom: now,
          },
        });
        await tx.publicationMatchState.upsert({
          where: { publicationId },
          create: {
            publicationId,
            outcome: variant ? 'LINKED' : 'UNCLASSIFIED',
            reasons: [],
            detail: { manual: true },
            rulesVersion: MATCHING_RULES_VERSION,
            evaluatedAt: now,
          },
          update: {
            outcome: variant ? 'LINKED' : 'UNCLASSIFIED',
            reasons: [],
            detail: { manual: true },
            rulesVersion: MATCHING_RULES_VERSION,
            evaluatedAt: now,
          },
        });
        const resolved = await tx.matchReport.updateMany({
          where: { publicationId, resolvedAt: null },
          data: { resolvedAt: now },
        });
        await this.audit(
          tx,
          actorUserId,
          'catalog.review.link_set',
          publicationId,
          {
            before: summarizeLink(current),
            after: {
              variantKey: variant?.key ?? null,
              level,
              origin: 'MANUAL',
            },
            reason,
            reportsResolved: resolved.count,
          },
        );
      },
      { timeout: 30_000 },
    );
    return this.getPublication(publicationId);
  }

  /**
   * Corrects the normalization through the override columns, which automatic
   * renormalization never touches. Matching is re-run for the publication.
   */
  async correctNormalization(
    actorUserId: string,
    publicationId: string,
    input: Record<string, unknown>,
  ): Promise<PublicationReviewDetail> {
    const reason = parseReason(input.reason);
    const { reason: _reason, ...fields } = input;
    const correction = parseNormalizationCorrection(fields);
    await this.prisma.$transaction(
      async (tx) => {
        if (!(await lockPublicationRow(tx, publicationId))) {
          throw new ReviewError('PUBLICATION_NOT_FOUND');
        }
        const row = await tx.publication.findUniqueOrThrow({
          where: { id: publicationId },
        });
        let overrideBrandId: string | undefined;
        if (correction.brandSlug !== undefined) {
          const brand = await tx.brand.findUnique({
            where: { slug: correction.brandSlug },
          });
          if (!brand)
            throw new ReviewError('INVALID_CORRECTION', 'unknown brand');
          overrideBrandId = brand.id;
        }
        const before = this.effectiveOf(row);
        const resolved = [
          ...new Set([...row.reviewResolved, ...correction.resolves]),
        ];
        const updated = await tx.publication.update({
          where: { id: publicationId },
          data: {
            ...(correction.unitsPerPack !== undefined
              ? { overrideUnitsPerPack: correction.unitsPerPack }
              : {}),
            ...(correction.packType !== undefined
              ? { overridePackType: correction.packType }
              : {}),
            ...(correction.unitType !== undefined
              ? { overrideUnitType: correction.unitType }
              : {}),
            ...(correction.content
              ? {
                  overrideContentPerUnit: correction.content.amount,
                  overrideContentUnit: correction.content.unit,
                }
              : {}),
            ...(overrideBrandId !== undefined ? { overrideBrandId } : {}),
            reviewResolved: { set: resolved },
          },
        });
        await this.audit(
          tx,
          actorUserId,
          'catalog.review.normalization_corrected',
          publicationId,
          {
            before: this.effectiveOf(row),
            after: this.effectiveOf(updated),
            effectiveBefore: before,
            resolves: correction.resolves,
            reason,
          },
        );
      },
      { timeout: 30_000 },
    );
    await this.matching.matchPublications([publicationId]);
    return this.getPublication(publicationId);
  }

  /**
   * Reverts a reviewer's decision so that automatic processing applies again.
   * `LINK` closes the manual link (kept in the history); `NORMALIZATION`
   * clears every override and resolved reason.
   */
  async revert(
    actorUserId: string,
    publicationId: string,
    input: { target: 'LINK' | 'NORMALIZATION'; reason: unknown },
  ): Promise<PublicationReviewDetail> {
    const reason = parseReason(input.reason);
    await this.prisma.$transaction(
      async (tx) => {
        if (!(await lockPublicationRow(tx, publicationId))) {
          throw new ReviewError('PUBLICATION_NOT_FOUND');
        }
        const now = this.clock.now();
        if (input.target === 'LINK') {
          const current = await tx.publicationMatchLink.findFirst({
            where: { publicationId, validTo: null, origin: 'MANUAL' },
            include: { variant: { select: { key: true } } },
          });
          if (!current) throw new ReviewError('NOTHING_TO_REVERT');
          await tx.publicationMatchLink.update({
            where: { id: current.id },
            data: { validTo: now },
          });
          await this.audit(
            tx,
            actorUserId,
            'catalog.review.link_reverted',
            publicationId,
            {
              before: summarizeLink(current),
              after: { origin: 'AUTO' },
              reason,
            },
          );
          return;
        }
        const row = await tx.publication.findUniqueOrThrow({
          where: { id: publicationId },
        });
        const hasOverride =
          row.overrideBrandId !== null ||
          row.overridePackType !== null ||
          row.overrideUnitsPerPack !== null ||
          row.overrideUnitType !== null ||
          row.overrideContentPerUnit !== null ||
          row.overrideContentUnit !== null ||
          row.reviewResolved.length > 0;
        if (!hasOverride) throw new ReviewError('NOTHING_TO_REVERT');
        const updated = await tx.publication.update({
          where: { id: publicationId },
          data: {
            overrideBrandId: null,
            overridePackType: null,
            overrideUnitsPerPack: null,
            overrideUnitType: null,
            overrideContentPerUnit: null,
            overrideContentUnit: null,
            reviewResolved: { set: [] },
          },
        });
        await this.audit(
          tx,
          actorUserId,
          'catalog.review.normalization_reverted',
          publicationId,
          {
            before: this.effectiveOf(row),
            after: this.effectiveOf(updated),
            reason,
          },
        );
      },
      { timeout: 30_000 },
    );
    await this.matching.matchPublications([publicationId]);
    return this.getPublication(publicationId);
  }

  // ---- professional reports ------------------------------------------

  /**
   * A professional reports that the match of a publication looks wrong. The
   * publication enters the review queue as "reported by a user". Reporting
   * the same publication twice while the report is open is a no-op. The
   * reporter's identity is kept only to de-duplicate and is never exposed.
   */
  async reportMatch(
    reporterUserId: string,
    publicationId: string,
    comment?: unknown,
  ): Promise<{ created: boolean }> {
    const text = parseComment(comment);
    return this.prisma.$transaction(async (tx) => {
      const publication = await tx.publication.findFirst({
        where: { id: publicationId, status: 'ACTIVE' },
        select: { id: true },
      });
      if (!publication) throw new ReviewError('PUBLICATION_NOT_FOUND');
      const inserted = await tx.$queryRaw<{ id: string }[]>(
        Prisma.sql`INSERT INTO "match_reports" ("id", "publicationId", "reporterUserId", "comment")
          VALUES (gen_random_uuid(), ${publicationId}::uuid, ${reporterUserId}::uuid, ${text})
          ON CONFLICT ("publicationId", "reporterUserId") WHERE "resolvedAt" IS NULL DO NOTHING
          RETURNING "id"`,
      );
      const created = inserted.length > 0;
      if (created) {
        await this.audit(
          tx,
          reporterUserId,
          'catalog.review.match_reported',
          publicationId,
          {
            hasComment: text !== null,
          },
        );
      }
      return { created };
    });
  }

  // ---- helpers --------------------------------------------------------

  private effectiveOf(row: {
    brandId: string | null;
    packType: string | null;
    unitsPerPack: number | null;
    unitType: string | null;
    contentPerUnit: Prisma.Decimal | null;
    contentUnit: BaseUnit | null;
    overrideBrandId: string | null;
    overridePackType: string | null;
    overrideUnitsPerPack: number | null;
    overrideUnitType: string | null;
    overrideContentPerUnit: Prisma.Decimal | null;
    overrideContentUnit: BaseUnit | null;
  }): NormalizationView {
    return effectiveNormalization(
      {
        brandId: row.brandId,
        packType: row.packType,
        unitsPerPack: row.unitsPerPack,
        unitType: row.unitType,
        contentPerUnit: decimalOut(row.contentPerUnit),
        contentUnit: row.contentUnit,
      },
      {
        brandId: row.overrideBrandId,
        packType: row.overridePackType,
        unitsPerPack: row.overrideUnitsPerPack,
        unitType: row.overrideUnitType,
        contentPerUnit: decimalOut(row.overrideContentPerUnit),
        contentUnit: row.overrideContentUnit,
      },
    );
  }

  private async audit(
    tx: Prisma.TransactionClient,
    actorUserId: string,
    action: string,
    publicationId: string,
    metadata: Record<string, unknown>,
  ): Promise<void> {
    await tx.auditEvent.create({
      data: {
        actorUserId,
        action,
        result: 'success',
        targetType: 'publication',
        targetId: publicationId,
        metadata: metadata as Prisma.InputJsonObject,
      },
    });
  }
}

function summarizeLink(
  link: {
    variant: { key: string } | null;
    level: MatchLevel | null;
    origin: LinkOrigin;
  } | null,
): LinkSummary | null {
  return link
    ? {
        variantKey: link.variant?.key ?? null,
        level: link.level,
        origin: link.origin,
      }
    : null;
}
