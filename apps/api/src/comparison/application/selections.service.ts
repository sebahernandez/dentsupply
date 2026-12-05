import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, PrismaClient } from '@dentsupply/db';
import { checkAssignable, type Strategy } from '@dentsupply/comparison';
import {
  CLOCK,
  type Clock,
} from '../../clinics/application/ports/clock.port.js';
import { PRISMA } from '../../database.module.js';
import {
  offerNotAssignable,
  selectionChanged,
  selectionExists,
} from '../http/comparison-errors.js';
import { asJson } from './json.js';
import { lockOwnedRun } from './locks.js';
import {
  runJson,
  selectionView,
  suggestionOf,
  type RunJson,
  type SelectionRow,
} from './views.js';

type Tx = Prisma.TransactionClient;

/**
 * HU-047: the editable selection of a run. The run itself never changes: the
 * selection holds its own picks (one per run), recomputes coverage, supplier
 * subtotals and the total on every read, and is saved on each change with an
 * optimistic `version` so two tabs cannot overwrite each other silently.
 */
@Injectable()
export class SelectionsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  private async load(tx: Tx, ownerId: string, listId: string, runId: string) {
    await lockOwnedRun(tx, ownerId, listId, runId);
    const run = await tx.comparisonRun.findFirstOrThrow({
      where: { id: runId, listId, ownerId },
      select: { items: true, strategies: true },
    });
    const selection = await tx.comparisonSelection.findUnique({
      where: { runId },
    });
    return { run: runJson(run), selection };
  }

  async get(ownerId: string, listId: string, runId: string) {
    const run = await this.prisma.comparisonRun.findFirst({
      where: { id: runId, listId, ownerId },
      select: { items: true, strategies: true },
    });
    if (!run) throw new NotFoundException();
    const selection = await this.prisma.comparisonSelection.findUnique({
      where: { runId },
    });
    if (!selection) throw new NotFoundException();
    return {
      selection: selectionView(runJson(run), selection as SelectionRow),
    };
  }

  /**
   * Creates the selection from a strategy. One per run: when it exists the
   * caller is offered to restart it (`replaceExisting`), never a second one.
   */
  async start(
    ownerId: string,
    listId: string,
    runId: string,
    strategy: Strategy,
    replaceExisting: boolean,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const { run, selection } = await this.load(tx, ownerId, listId, runId);
      const picks = { ...suggestionOf(run, strategy) };
      if (selection && !replaceExisting)
        throw selectionExists(selection.version);
      const now = this.clock.now();
      const saved = selection
        ? await tx.comparisonSelection.update({
            where: { id: selection.id },
            data: {
              startStrategy: strategy,
              picks: asJson(picks),
              version: { increment: 1 },
              updatedAt: now,
            },
          })
        : await tx.comparisonSelection.create({
            data: {
              runId,
              ownerId,
              startStrategy: strategy,
              picks: asJson(picks),
              updatedAt: now,
            },
          });
      if (selection) await this.markDraftsStale(tx, runId);
      return {
        created: selection === null,
        selection: selectionView(run, saved as SelectionRow),
      };
    });
  }

  /** Sets (or empties) the offer of one item. */
  async setItem(
    ownerId: string,
    listId: string,
    runId: string,
    itemId: string,
    publicationId: string | null,
    expectedVersion: number,
  ) {
    return this.edit(ownerId, listId, runId, expectedVersion, (run, picks) => {
      const item = run.items.find((i) => i.itemId === itemId);
      if (!item) throw new NotFoundException();
      if (publicationId !== null) {
        const refusal = checkAssignable(item, publicationId);
        if (refusal) throw offerNotAssignable(refusal);
      }
      picks[itemId] = publicationId;
    });
  }

  /** Back to the starting strategy's offer for one item. */
  async revertItem(
    ownerId: string,
    listId: string,
    runId: string,
    itemId: string,
    expectedVersion: number,
  ) {
    return this.edit(
      ownerId,
      listId,
      runId,
      expectedVersion,
      (run, picks, selection) => {
        if (!run.items.some((i) => i.itemId === itemId)) {
          throw new NotFoundException();
        }
        picks[itemId] =
          suggestionOf(run, selection.startStrategy)[itemId] ?? null;
      },
    );
  }

  /** Every item back to the starting strategy: no manual mark is left. */
  async reset(
    ownerId: string,
    listId: string,
    runId: string,
    expectedVersion: number,
  ) {
    return this.edit(
      ownerId,
      listId,
      runId,
      expectedVersion,
      (run, picks, selection) => {
        Object.assign(picks, suggestionOf(run, selection.startStrategy));
      },
    );
  }

  private async edit(
    ownerId: string,
    listId: string,
    runId: string,
    expectedVersion: number,
    change: (
      run: RunJson,
      picks: Record<string, string | null>,
      selection: { startStrategy: Strategy },
    ) => void,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const { run, selection } = await this.load(tx, ownerId, listId, runId);
      if (!selection) throw new NotFoundException();
      if (selection.version !== expectedVersion) {
        throw selectionChanged(selectionView(run, selection as SelectionRow));
      }
      const picks = {
        ...(selection.picks as Record<string, string | null>),
      };
      change(run, picks, selection);
      const saved = await tx.comparisonSelection.update({
        where: { id: selection.id },
        data: {
          picks: asJson(picks),
          version: { increment: 1 },
          updatedAt: this.clock.now(),
        },
      });
      await this.markDraftsStale(tx, runId);
      return { selection: selectionView(run, saved as SelectionRow) };
    });
  }

  /** HU-048: existing drafts are kept and flagged "la selección cambió". */
  private async markDraftsStale(tx: Tx, runId: string): Promise<void> {
    await tx.rfqDraft.updateMany({
      where: { runId },
      data: { selectionChanged: true },
    });
  }
}
