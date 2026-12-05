import { buildPlan } from './plan.js';
import type { ItemEvaluation, Plan } from './types.js';

export type AssignmentRefusal =
  /** Not among the offers that were eligible in the run (HU-047). */
  | 'NOT_ELIGIBLE_IN_RUN'
  /** In another currency: shown, never compared, never assigned (HU-044). */
  | 'OTHER_CURRENCY';

/**
 * HU-047: an item may only take an offer that took part in the run. The
 * `publicationId` of a POSSIBLE offer that was not approved when the run was
 * made, or of an offer the run never saw, is refused.
 */
export function checkAssignable(
  item: ItemEvaluation,
  publicationId: string,
): AssignmentRefusal | null {
  const offer = item.offers.find((o) => o.publicationId === publicationId);
  if (!offer) return 'NOT_ELIGIBLE_IN_RUN';
  if (offer.status === 'OTHER_CURRENCY') return 'OTHER_CURRENCY';
  return null;
}

export interface SelectionLine {
  itemId: string;
  /** Marked "ajustada manualmente": differs from the starting strategy. */
  adjusted: boolean;
  /** What the starting strategy suggested for the item. */
  suggestedPublicationId: string | null;
}

export interface SelectionResult {
  plan: Plan;
  lines: SelectionLine[];
}

/** Recomputes a selection at once: coverage, subtotals and the known total. */
export function evaluateSelection(
  items: readonly ItemEvaluation[],
  picks: Readonly<Record<string, string | null | undefined>>,
  suggestion: Readonly<Record<string, string | null | undefined>>,
): SelectionResult {
  return {
    plan: buildPlan(items, picks),
    lines: items
      .slice()
      .sort((a, b) => a.position - b.position)
      .map((item) => {
        const current = picks[item.itemId] ?? null;
        const suggested = suggestion[item.itemId] ?? null;
        return {
          itemId: item.itemId,
          adjusted: current !== suggested,
          suggestedPublicationId: suggested,
        };
      }),
  };
}
