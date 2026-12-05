import type { Prisma } from '@dentsupply/db';
import {
  evaluateSelection,
  strategyKey,
  type ItemEvaluation,
  type Strategy,
  type StrategyOutcome,
} from '@dentsupply/comparison';

/** The JSON columns of a run, typed (they were written by this module). */
export interface RunJson {
  items: ItemEvaluation[];
  strategies: { minCost: StrategyOutcome; minSuppliers: StrategyOutcome };
}

export const runJson = (row: {
  items: Prisma.JsonValue;
  strategies: Prisma.JsonValue;
}): RunJson => ({
  items: row.items as unknown as ItemEvaluation[],
  strategies: row.strategies as unknown as RunJson['strategies'],
});

export const suggestionOf = (
  run: RunJson,
  strategy: Strategy,
): Record<string, string | null> => run.strategies[strategyKey(strategy)].picks;

export interface RunRow {
  id: string;
  listId: string;
  versionId: string;
  versionNumber: number;
  createdAt: Date;
  versionSearchStatus: string;
  items: Prisma.JsonValue;
  strategies: Prisma.JsonValue;
  approvalsUsed: Prisma.JsonValue;
  variantChoicesUsed: Prisma.JsonValue;
  warnings: Prisma.JsonValue;
  summary: Prisma.JsonValue;
}

/** A run as the owner sees it: the fixed copy, exactly as it was computed. */
export function runView(row: RunRow) {
  return {
    id: row.id,
    listId: row.listId,
    versionNumber: row.versionNumber,
    comparedAt: row.createdAt.toISOString(),
    versionSearchStatus: row.versionSearchStatus,
    currency: 'CLP',
    summary: row.summary,
    warnings: row.warnings,
    approvalsUsed: row.approvalsUsed,
    variantChoicesUsed: row.variantChoicesUsed,
    items: row.items,
    strategies: row.strategies,
  };
}

export interface SelectionRow {
  id: string;
  runId: string;
  startStrategy: Strategy;
  picks: Prisma.JsonValue;
  version: number;
  updatedAt: Date;
}

/** HU-047: lines, coverage and totals recomputed from the stored picks. */
export function selectionView(run: RunJson, row: SelectionRow) {
  const picks = row.picks as Record<string, string | null>;
  const result = evaluateSelection(
    run.items,
    picks,
    suggestionOf(run, row.startStrategy),
  );
  const adjusted = new Map(result.lines.map((l) => [l.itemId, l] as const));
  return {
    id: row.id,
    runId: row.runId,
    startStrategy: row.startStrategy,
    version: row.version,
    updatedAt: row.updatedAt.toISOString(),
    lines: result.plan.lines.map((line) => ({
      ...line,
      adjusted: adjusted.get(line.itemId)?.adjusted ?? false,
      suggestedPublicationId:
        adjusted.get(line.itemId)?.suggestedPublicationId ?? null,
    })),
    suppliers: result.plan.suppliers,
    coverage: result.plan.coverage,
    supplierCount: result.plan.supplierCount,
    knownTotal: result.plan.knownTotal,
    costedItems: result.plan.costedItems,
    warnings: result.plan.warnings,
  };
}

/** Light columns of the history list (HU-050). */
export function runSummary(strategies: RunJson['strategies']) {
  const part = (s: StrategyOutcome) => ({
    covered: s.plan.coverage.covered,
    total: s.plan.coverage.total,
    knownTotal: s.plan.knownTotal,
    supplierCount: s.plan.supplierCount,
    approximate: s.approximate,
  });
  return {
    minCost: part(strategies.minCost),
    minSuppliers: part(strategies.minSuppliers),
  };
}
