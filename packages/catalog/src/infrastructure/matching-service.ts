import { Prisma, type PrismaClient } from '@dentsupply/db';
import { canonicalJson } from '../domain/canonical-json.js';
import { effectiveNormalization } from '../domain/normalizer.js';
import {
  MATCHING_RULES_VERSION,
  matchPublication,
  type MatchDecision,
  type MatchPublication,
  type MatchVariant,
} from '../domain/matcher.js';
import type { JsonValue } from '../domain/types.js';
import {
  noopLogger,
  systemClock,
  type AuditLog,
  type Clock,
  type LoggerPort,
} from '../application/ports.js';
import { lockPublicationRow, withAdvisoryLock } from './advisory-lock.js';
import { loadMatchVariants } from './canonical-snapshot.js';

/** Name of the advisory lock that serializes matching runs. */
export const MATCH_LOCK = 'catalog.match';

export interface MatchRunSummary {
  evaluated: number;
  /** New current link written (first link or a changed one). */
  linked: number;
  /** Same link and evidence as before: nothing written. */
  unchanged: number;
  /** An automatic link was closed because the publication no longer matches. */
  closed: number;
  unclassified: number;
  review: number;
  /** Publications with a manual decision, which automatic matching never touches. */
  skippedManual: number;
}

export interface MatchScope {
  sourceId?: string;
  publicationIds?: string[];
}

export interface MatchingDeps {
  prisma: PrismaClient;
  audit?: AuditLog;
  clock?: Clock;
  logger?: LoggerPort;
  pageSize?: number;
}

const emptySummary = (): MatchRunSummary => ({
  evaluated: 0,
  linked: 0,
  unchanged: 0,
  closed: 0,
  unclassified: 0,
  review: 0,
  skippedManual: 0,
});

/**
 * Runs the matching rules over stored publications (HU-026, HU-027).
 *
 * - Idempotent: a publication whose decision did not change gets no new link.
 * - Serialized: runs take one advisory lock, and every publication is
 *   re-read under a row lock, so a concurrent reviewer correction can never
 *   interleave. The partial unique index on current links is the last line of
 *   defense: two current links for one publication are impossible.
 * - Manual decisions (origin MANUAL) are never touched until a reviewer
 *   reverts them.
 */
export class MatchingService {
  private readonly prisma: PrismaClient;
  private readonly audit: AuditLog | undefined;
  private readonly clock: Clock;
  private readonly logger: LoggerPort;
  private readonly pageSize: number;

  constructor(deps: MatchingDeps) {
    this.prisma = deps.prisma;
    this.audit = deps.audit;
    this.clock = deps.clock ?? systemClock;
    this.logger = deps.logger ?? noopLogger;
    this.pageSize = deps.pageSize ?? 200;
  }

  /** Matches every non-invalid publication (after a canonical load). */
  matchAll(): Promise<MatchRunSummary> {
    return this.match({});
  }

  /** Matches the publications of one source (after a sync run). */
  matchSource(sourceId: string): Promise<MatchRunSummary> {
    return this.match({ sourceId });
  }

  /** Matches specific publications (after a manual normalization change). */
  matchPublications(publicationIds: string[]): Promise<MatchRunSummary> {
    return this.match({ publicationIds });
  }

  async match(scope: MatchScope): Promise<MatchRunSummary> {
    const summary = await withAdvisoryLock(
      this.prisma,
      MATCH_LOCK,
      async () => {
        const variants = await loadMatchVariants(this.prisma);
        const brandSlugs = new Map(
          (
            await this.prisma.brand.findMany({
              select: { id: true, slug: true },
            })
          ).map((b) => [b.id, b.slug] as const),
        );
        const totals = emptySummary();
        let cursor: string | null = null;
        for (;;) {
          const page: { id: string }[] = await this.prisma.publication.findMany(
            {
              where: {
                status: { not: 'INVALID' },
                ...(scope.sourceId ? { sourceId: scope.sourceId } : {}),
                ...(scope.publicationIds
                  ? { id: { in: scope.publicationIds } }
                  : {}),
                ...(cursor ? { id: { gt: cursor } } : {}),
              },
              orderBy: { id: 'asc' },
              take: this.pageSize,
              select: { id: true },
            },
          );
          if (page.length === 0) break;
          for (const { id } of page) {
            const result = await this.matchOne(id, variants, brandSlugs);
            totals.evaluated += 1;
            for (const key of result) totals[key] += 1;
          }
          cursor = page[page.length - 1]?.id ?? null;
        }
        return totals;
      },
    );
    this.logger.info(
      { ...summary, ...scope, publicationIds: undefined },
      'matching run finished',
    );
    await this.audit
      ?.record({
        action: 'catalog.match_run.finished',
        result: 'success',
        metadata: {
          rulesVersion: MATCHING_RULES_VERSION,
          sourceId: scope.sourceId ?? null,
          publications: scope.publicationIds?.length ?? null,
          ...summary,
        },
      })
      .catch(() => undefined);
    return summary;
  }

  /** One publication, in its own transaction under its row lock. */
  private async matchOne(
    publicationId: string,
    variants: readonly MatchVariant[],
    brandSlugs: ReadonlyMap<string, string>,
  ): Promise<Exclude<keyof MatchRunSummary, 'evaluated'>[]> {
    return this.prisma.$transaction(
      async (tx) => {
        if (!(await lockPublicationRow(tx, publicationId))) return [];
        const row = await tx.publication.findUnique({
          where: { id: publicationId },
          include: { matchLinks: { where: { validTo: null } } },
        });
        if (!row || row.status === 'INVALID') return [];
        const current = row.matchLinks[0] ?? null;
        if (current?.origin === 'MANUAL') return ['skippedManual'];

        const effective = effectiveNormalization(
          {
            brandId: row.brandId,
            packType: row.packType,
            unitsPerPack: row.unitsPerPack,
            unitType: row.unitType,
            contentPerUnit: row.contentPerUnit?.toFixed() ?? null,
            contentUnit: row.contentUnit,
          },
          {
            brandId: row.overrideBrandId,
            packType: row.overridePackType,
            unitsPerPack: row.overrideUnitsPerPack,
            unitType: row.overrideUnitType,
            contentPerUnit: row.overrideContentPerUnit?.toFixed() ?? null,
            contentUnit: row.overrideContentUnit,
          },
        );
        // Only publication facts reach the matcher: never the supplier.
        const input: MatchPublication = {
          title: row.title,
          brandId: effective.brandId,
          brandSlug: effective.brandId
            ? (brandSlugs.get(effective.brandId) ?? null)
            : null,
          gtin: row.gtin,
          manufacturerCode: row.manufacturerCode,
          contentPerUnit: effective.contentPerUnit,
          contentUnit: effective.contentUnit,
        };
        const decision = matchPublication(input, variants);
        const now = this.clock.now();
        await this.writeState(tx, publicationId, decision, now);

        if (decision.outcome === 'LINKED') {
          const evidence = decision.evidence as unknown as JsonValue;
          if (
            current &&
            current.variantId === decision.variantId &&
            current.level === decision.level &&
            canonicalJson(current.evidence as JsonValue) ===
              canonicalJson(evidence)
          ) {
            return ['unchanged'];
          }
          if (current) {
            await tx.publicationMatchLink.update({
              where: { id: current.id },
              data: { validTo: now },
            });
          }
          await tx.publicationMatchLink.create({
            data: {
              publicationId,
              variantId: decision.variantId,
              level: decision.level,
              origin: 'AUTO',
              evidence: evidence as Prisma.InputJsonValue,
              rulesVersion: MATCHING_RULES_VERSION,
              validFrom: now,
            },
          });
          return ['linked'];
        }

        if (current) {
          await tx.publicationMatchLink.update({
            where: { id: current.id },
            data: { validTo: now },
          });
        }
        const kind = decision.outcome === 'REVIEW' ? 'review' : 'unclassified';
        return current ? [kind, 'closed'] : [kind];
      },
      { timeout: 30_000 },
    );
  }

  private async writeState(
    tx: Prisma.TransactionClient,
    publicationId: string,
    decision: MatchDecision,
    now: Date,
  ): Promise<void> {
    const data =
      decision.outcome === 'LINKED'
        ? {
            outcome: 'LINKED' as const,
            reasons: [] as ('IDENTIFIER_CONFLICT' | 'TIE')[],
            detail: {
              variantKey: decision.variantKey,
            } as Prisma.InputJsonValue,
          }
        : decision.outcome === 'REVIEW'
          ? {
              outcome: 'REVIEW' as const,
              reasons: [decision.reason],
              detail: decision.detail as unknown as Prisma.InputJsonValue,
            }
          : {
              outcome: 'UNCLASSIFIED' as const,
              reasons: [] as ('IDENTIFIER_CONFLICT' | 'TIE')[],
              detail: decision.detail as unknown as Prisma.InputJsonValue,
            };
    await tx.publicationMatchState.upsert({
      where: { publicationId },
      create: {
        publicationId,
        ...data,
        rulesVersion: MATCHING_RULES_VERSION,
        evaluatedAt: now,
      },
      update: {
        ...data,
        rulesVersion: MATCHING_RULES_VERSION,
        evaluatedAt: now,
      },
    });
  }
}
