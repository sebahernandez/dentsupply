import {
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import type { Prisma, PrismaClient } from '@dentsupply/db';
import {
  compareStrategies,
  evaluateItem,
  readStoredSearch,
  resolveRequestedUnit,
  type ApprovalFacts,
  type VariantChoiceFacts,
  type ItemEvaluation,
  type RawItem,
} from '@dentsupply/comparison';
import {
  CLOCK,
  type Clock,
} from '../../clinics/application/ports/clock.port.js';
import { PRISMA } from '../../database.module.js';
import {
  comparisonSearchInProgress,
  draftNotComparable,
  searchResultsOutdated,
} from '../http/comparison-errors.js';
import {
  COMPARISON_HOOKS,
  type ComparisonHooks,
} from '../comparison.config.js';
import { asJson } from './json.js';
import { runSummary, runView, type RunJson } from './views.js';

/**
 * Comparison runs (HU-043, HU-050). A run is computed inside the request from
 * the offers STORED in the confirmed version (the catalog is never queried)
 * and saved as a fixed copy. The version/owner pair is serialized with an
 * advisory lock: a request that arrives while another one is computing waits
 * and returns that same run instead of creating a second one.
 */
@Injectable()
export class ComparisonRunsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(CLOCK) private readonly clock: Clock,
    @Optional()
    @Inject(COMPARISON_HOOKS)
    private readonly hooks: ComparisonHooks | null,
  ) {}

  async compare(ownerId: string, listId: string, version: number | 'draft') {
    const list = await this.prisma.productList.findFirst({
      where: { id: listId, ownerId },
      select: { id: true },
    });
    if (!list) throw new NotFoundException();
    if (version === 'draft') throw draftNotComparable();
    const row = await this.prisma.productListVersion.findFirst({
      where: { listId, number: version },
      select: { id: true, number: true, searchStatus: true },
    });
    if (!row) throw new NotFoundException();
    if (row.searchStatus === 'PENDING' || row.searchStatus === 'RUNNING') {
      throw comparisonSearchInProgress();
    }

    const key = `comparison:${row.id}:${ownerId}`;
    const runId = await this.prisma.$transaction(
      async (tx) => {
        const before = await tx.comparisonRun.findMany({
          where: { versionId: row.id, ownerId },
          select: { id: true },
        });
        const [lock] = await tx.$queryRaw<{ free: boolean }[]>`
          SELECT pg_try_advisory_xact_lock(hashtextextended(${key}, 0)) AS "free"`;
        if (lock && !lock.free) {
          // Someone is computing this very comparison: wait for it and share.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
          const shared = await tx.comparisonRun.findFirst({
            where: {
              versionId: row.id,
              ownerId,
              id: { notIn: before.map((r) => r.id) },
            },
            select: { id: true },
          });
          if (shared) return shared.id;
          // The other request failed before saving anything: compute here.
        }
        await this.hooks?.afterLock?.();
        return this.computeAndStore(tx, ownerId, listId, row);
      },
      { timeout: 60_000, maxWait: 30_000 },
    );
    return this.get(ownerId, listId, runId);
  }

  private async computeAndStore(
    tx: Prisma.TransactionClient,
    ownerId: string,
    listId: string,
    version: { id: string; number: number; searchStatus: string },
  ): Promise<string> {
    const now = this.clock.now();
    const items = await tx.productListVersionItem.findMany({
      where: { versionId: version.id },
      orderBy: { position: 'asc' },
    });
    const approvals = await tx.comparisonApproval.findMany({
      where: { versionId: version.id, ownerId },
    });

    const choices = await tx.comparisonVariantChoice.findMany({
      where: { versionId: version.id, ownerId },
    });

    const raws: RawItem[] = [];
    let withoutSupplier = 0;
    for (const item of items) {
      const stored = readStoredSearch(item);
      withoutSupplier += stored.offersWithoutSupplierId;
      raws.push({
        itemId: item.id,
        position: item.position,
        description: item.description,
        quantity: item.quantity === null ? '0' : item.quantity.toFixed(),
        unit: item.unit,
        requestedUnit: resolveRequestedUnit(item.unit),
        searchState: stored.state,
        variants: stored.variants,
        offers: stored.offers,
      });
    }
    // HU-045: never guess a supplier by its name.
    if (withoutSupplier > 0) throw searchResultsOutdated(withoutSupplier);

    const facts: ApprovalFacts[] = approvals.map((a) => ({
      approvalId: a.id,
      itemId: a.itemId,
      publicationId: a.publicationId,
    }));
    const choiceFacts: VariantChoiceFacts[] = choices.map((c) => ({
      choiceId: c.id,
      itemId: c.itemId,
      variantId: c.variantId,
    }));
    const evaluated: ItemEvaluation[] = raws.map((raw) =>
      evaluateItem(raw, facts, now, choiceFacts),
    );
    const strategies = compareStrategies(evaluated);

    const notSearched = evaluated.filter(
      (i) => i.searchState === 'NOT_SEARCHED',
    ).length;
    const staleOffers = evaluated.reduce(
      (n, i) => n + i.offers.filter((o) => o.stale).length,
      0,
    );
    const needVariantChoice = evaluated.filter(
      (i) => i.variantChoice.required,
    ).length;
    const unavailableChoices = evaluated.reduce(
      (n, i) => n + i.variantChoice.unavailable.length,
      0,
    );
    const warnings: Record<string, unknown>[] = [];
    if (notSearched > 0) {
      warnings.push({
        code: 'ITEMS_WITHOUT_SEARCH',
        items: notSearched,
        versionSearchStatus: version.searchStatus,
      });
    }
    if (staleOffers > 0) {
      warnings.push({ code: 'STALE_PRICES', offers: staleOffers });
    }
    if (needVariantChoice > 0) {
      warnings.push({
        code: 'VARIANT_CHOICE_REQUIRED',
        items: needVariantChoice,
      });
    }
    if (unavailableChoices > 0) {
      warnings.push({
        code: 'VARIANT_CHOICE_UNAVAILABLE',
        choices: unavailableChoices,
      });
    }
    const used = new Set(
      evaluated.flatMap((i) =>
        i.offers.flatMap((o) => (o.approvalId === null ? [] : [o.approvalId])),
      ),
    );
    const approvalsUsed = approvals
      .filter((a) => used.has(a.id))
      .map((a) => ({
        approvalId: a.id,
        itemId: a.itemId,
        publicationId: a.publicationId,
        level: a.level,
        approvedAt: a.approvedAt.toISOString(),
      }));

    // HU-044: the choices that actually restricted an item, as they were.
    const variantChoicesUsed = evaluated.flatMap((i) => {
      const chosen = new Set(i.variantChoice.chosen);
      return choices
        .filter((c) => c.itemId === i.itemId && chosen.has(c.variantId))
        .map((c) => ({
          choiceId: c.id,
          itemId: c.itemId,
          variantId: c.variantId,
          variantName:
            i.variants.find((v) => v.variantId === c.variantId)?.name ?? '',
          chosenAt: c.chosenAt.toISOString(),
        }));
    });

    const run = await tx.comparisonRun.create({
      data: {
        ownerId,
        listId,
        versionId: version.id,
        versionNumber: version.number,
        createdAt: now,
        versionSearchStatus: version.searchStatus as 'DONE',
        items: asJson(evaluated),
        strategies: asJson(strategies),
        approvalsUsed: asJson(approvalsUsed),
        variantChoicesUsed: asJson(variantChoicesUsed),
        warnings: asJson(warnings),
        summary: asJson(runSummary(strategies as RunJson['strategies'])),
      },
      select: { id: true },
    });
    return run.id;
  }

  async get(ownerId: string, listId: string, runId: string) {
    const row = await this.prisma.comparisonRun.findFirst({
      where: { id: runId, listId, ownerId },
    });
    if (!row) throw new NotFoundException();
    return { run: runView(row) };
  }

  /** HU-050: newest first, with only the columns the history needs. */
  async history(ownerId: string, listId: string) {
    const list = await this.prisma.productList.findFirst({
      where: { id: listId, ownerId },
      select: { id: true },
    });
    if (!list) throw new NotFoundException();
    const rows = await this.prisma.comparisonRun.findMany({
      where: { listId, ownerId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: {
        id: true,
        createdAt: true,
        versionNumber: true,
        summary: true,
        selection: { select: { id: true } },
        _count: { select: { drafts: true } },
      },
    });
    return {
      comparisons: rows.map((row) => ({
        id: row.id,
        comparedAt: row.createdAt.toISOString(),
        versionNumber: row.versionNumber,
        summary: row.summary,
        hasSelection: row.selection !== null,
        draftCount: row._count.drafts,
      })),
    };
  }

  /** HU-050: a calculation, not uploaded data: the owner may delete it. */
  async remove(ownerId: string, listId: string, runId: string): Promise<void> {
    const result = await this.prisma.comparisonRun.deleteMany({
      where: { id: runId, listId, ownerId },
    });
    if (result.count === 0) throw new NotFoundException();
  }
}
