import { D, decimalString } from './decimal.js';
import {
  bestComputed,
  compareNames,
  compareOffers,
  covers,
} from './evaluate.js';
import { buildPlan } from './plan.js';
import type {
  ItemEvaluation,
  ParticipatingOffer,
  Strategy,
  StrategyOutcome,
} from './types.js';

/** HU-045: up to this many candidate suppliers the optimum is exact. */
export const EXACT_SUPPLIER_LIMIT = 20;

type Picks = Record<string, string | null>;

/** HU-044: the cheapest eligible offer of each item, or none with a reason. */
export function pickMinCost(items: readonly ItemEvaluation[]): Picks {
  const picks: Picks = {};
  for (const item of items) {
    picks[item.itemId] =
      item.searchState === 'SEARCHED'
        ? (bestComputed(item.offers)?.publicationId ?? null)
        : null;
  }
  return picks;
}

interface Candidate {
  supplierId: string;
  name: string;
  mask: bigint;
  /** Best COMPUTED offer of the supplier per item index. */
  best: (ParticipatingOffer | null)[];
}

const idOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

function candidatesOf(items: readonly ItemEvaluation[]): Candidate[] {
  const bySupplier = new Map<string, Candidate>();
  items.forEach((item, index) => {
    if (item.searchState !== 'SEARCHED') return;
    for (const offer of item.offers) {
      if (!covers(offer)) continue;
      let candidate = bySupplier.get(offer.supplierId);
      if (!candidate) {
        candidate = {
          supplierId: offer.supplierId,
          name: offer.supplierName,
          mask: 0n,
          best: items.map(() => null),
        };
        bySupplier.set(offer.supplierId, candidate);
      }
      candidate.mask |= 1n << BigInt(index);
    }
    for (const candidate of bySupplier.values()) {
      candidate.best[index] = bestComputed(
        item.offers.filter((o) => o.supplierId === candidate.supplierId),
      );
    }
  });
  return [...bySupplier.values()].sort(
    (a, b) =>
      compareNames(a.name, b.name) || idOrder(a.supplierId, b.supplierId),
  );
}

const popcount = (mask: bigint): number => {
  let count = 0;
  let rest = mask;
  while (rest > 0n) {
    if ((rest & 1n) === 1n) count += 1;
    rest >>= 1n;
  }
  return count;
};

/** Known total of a set of suppliers: the cheapest of them per item. */
function knownTotalOf(
  chosen: readonly Candidate[],
  itemCount: number,
): InstanceType<typeof D> {
  let total = new D(0);
  for (let i = 0; i < itemCount; i += 1) {
    let low: InstanceType<typeof D> | null = null;
    for (const candidate of chosen) {
      const cost = candidate.best[i]?.cost;
      if (cost === null || cost === undefined) continue;
      const value = new D(cost);
      if (low === null || value.lt(low)) low = value;
    }
    if (low !== null) total = total.plus(low);
  }
  return total;
}

const namesKey = (chosen: readonly Candidate[]): string[] =>
  chosen.map((c) => c.name);

function compareNameLists(a: readonly string[], b: readonly string[]): number {
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    const diff = compareNames(a[i] as string, b[i] as string);
    if (diff !== 0) return diff;
  }
  return a.length - b.length;
}

/** Smallest covering sets of exactly `size` suppliers (exhaustive, pruned). */
function coveringSetsOfSize(
  candidates: readonly Candidate[],
  target: bigint,
  size: number,
): Candidate[][] {
  const suffix: bigint[] = new Array(candidates.length + 1).fill(0n);
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    suffix[i] = (suffix[i + 1] as bigint) | (candidates[i] as Candidate).mask;
  }
  const found: Candidate[][] = [];
  const chosen: Candidate[] = [];
  const walk = (start: number, covered: bigint): void => {
    if (chosen.length === size) {
      if (covered === target) found.push([...chosen]);
      return;
    }
    const needed = size - chosen.length;
    for (let i = start; i <= candidates.length - needed; i += 1) {
      const candidate = candidates[i] as Candidate;
      // Even taking everything that is left cannot reach the target.
      if (((covered | (suffix[i] as bigint)) & target) !== target) return;
      chosen.push(candidate);
      walk(i + 1, covered | candidate.mask);
      chosen.pop();
    }
  };
  walk(0, 0n);
  return found;
}

function exactCover(
  candidates: readonly Candidate[],
  target: bigint,
  itemCount: number,
): Candidate[] {
  if (target === 0n) return [];
  for (let size = 1; size <= candidates.length; size += 1) {
    const sets = coveringSetsOfSize(candidates, target, size);
    if (sets.length === 0) continue;
    // Same coverage, same number of suppliers: lower known total, then names.
    let best = sets[0] as Candidate[];
    let bestTotal = knownTotalOf(best, itemCount);
    for (const set of sets.slice(1)) {
      const total = knownTotalOf(set, itemCount);
      const order =
        total.comparedTo(bestTotal) ||
        compareNameLists(namesKey(set), namesKey(best)) ||
        compareNameLists(
          set.map((c) => c.supplierId),
          best.map((c) => c.supplierId),
        );
      if (order < 0) {
        best = set;
        bestTotal = total;
      }
    }
    return best;
  }
  return [];
}

/** Greedy cover with a redundancy pass: deterministic, not always optimal. */
function approximateCover(
  candidates: readonly Candidate[],
  target: bigint,
): Candidate[] {
  const chosen: Candidate[] = [];
  let covered = 0n;
  while (covered !== target) {
    let best: Candidate | null = null;
    let bestGain = 0;
    for (const candidate of candidates) {
      if (chosen.includes(candidate)) continue;
      const gain = popcount(candidate.mask & target & ~covered);
      if (gain > bestGain) {
        best = candidate;
        bestGain = gain;
      }
    }
    if (best === null) break;
    chosen.push(best);
    covered |= best.mask;
  }
  for (const candidate of [...chosen].reverse()) {
    const rest = chosen.filter((c) => c !== candidate);
    const union = rest.reduce((mask, c) => mask | c.mask, 0n);
    if ((union & target) === target)
      chosen.splice(chosen.indexOf(candidate), 1);
  }
  return chosen.sort(
    (a, b) =>
      compareNames(a.name, b.name) || idOrder(a.supplierId, b.supplierId),
  );
}

/**
 * HU-045: the set of suppliers covering the most items, then the fewest
 * suppliers, then the lowest known total, then the first names alphabetically.
 * Within the chosen suppliers each item takes the cheapest offer (HU-044);
 * when none of them is priceable it takes a covering offer without a cost.
 * Returns `approximate: true` above EXACT_SUPPLIER_LIMIT candidates.
 */
export function pickMinSuppliers(
  items: readonly ItemEvaluation[],
  exactLimit: number = EXACT_SUPPLIER_LIMIT,
): { picks: Picks; approximate: boolean; candidateSuppliers: number } {
  const candidates = candidatesOf(items);
  const target = candidates.reduce((mask, c) => mask | c.mask, 0n);
  const approximate = candidates.length > exactLimit;
  const chosen = approximate
    ? approximateCover(candidates, target)
    : exactCover(candidates, target, items.length);
  const chosenIds = new Set(chosen.map((c) => c.supplierId));

  const picks: Picks = {};
  items.forEach((item) => {
    picks[item.itemId] = null;
    if (item.searchState !== 'SEARCHED') return;
    const inside = item.offers.filter(
      (o) => covers(o) && chosenIds.has(o.supplierId),
    );
    const priced = bestComputed(inside);
    if (priced) {
      picks[item.itemId] = priced.publicationId;
      return;
    }
    const fallback = [...inside].sort(
      (a, b) =>
        compareNames(a.supplierName, b.supplierName) ||
        idOrder(a.publicationId, b.publicationId),
    )[0];
    picks[item.itemId] = fallback?.publicationId ?? null;
  });
  return { picks, approximate, candidateSuppliers: candidates.length };
}

/** Both strategies of a run (HU-044, HU-045), computed with the same rules. */
export function compareStrategies(items: readonly ItemEvaluation[]): {
  minCost: StrategyOutcome;
  minSuppliers: StrategyOutcome;
} {
  const costPicks = pickMinCost(items);
  const minCostPlan = buildPlan(items, costPicks);
  const minCost: StrategyOutcome = {
    strategy: 'MIN_COST',
    approximate: false,
    picks: costPicks,
    plan: minCostPlan,
    versusMinCost: null,
  };
  const { picks, approximate } = pickMinSuppliers(items);
  const plan = buildPlan(items, picks);
  const sameItems =
    plan.costedItems === minCostPlan.costedItems &&
    plan.lines.every(
      (line, index) =>
        (line.cost !== null) === (minCostPlan.lines[index]?.cost !== null),
    );
  const minSuppliers: StrategyOutcome = {
    strategy: 'MIN_SUPPLIERS',
    approximate,
    picks,
    plan,
    versusMinCost: {
      costDifference: decimalString(
        new D(plan.knownTotal).minus(minCostPlan.knownTotal),
      ),
      suppliersFewer: minCostPlan.supplierCount - plan.supplierCount,
      differentCostedItems: !sameItems,
    },
  };
  return { minCost, minSuppliers };
}

export const strategyKey = (strategy: Strategy): 'minCost' | 'minSuppliers' =>
  strategy === 'MIN_COST' ? 'minCost' : 'minSuppliers';

export { compareOffers };
