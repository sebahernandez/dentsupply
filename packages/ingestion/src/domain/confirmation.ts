import { hasOpenReasons, type ItemReason } from './reasons.js';

export interface ConfirmableItem {
  id: string;
  position: number;
  description: string;
  quantity: string | null;
  reasons: ItemReason[];
  deleted: boolean;
}

export interface OpenWarning {
  id: string;
  code: string;
  page: number | null;
}

export type ItemProblem =
  'OPEN_REASONS' | 'MISSING_DESCRIPTION' | 'MISSING_QUANTITY';

export interface ConfirmationBlock {
  code: 'LIST_EMPTY' | 'CONFIRMATION_BLOCKED';
  /** Active items with at least one problem, in list order. */
  items: { id: string; position: number; problems: ItemProblem[] }[];
  /** Unreadable parts of the document that are still pending (HU-023). */
  warnings: OpenWarning[];
  /** How many things stand between the list and its confirmation. */
  pendingCount: number;
}

/**
 * HU-021: a list is confirmed only when it has at least one active item, no
 * active item with open reasons, no active item without description or
 * quantity, and no pending notice about an unreadable part of the document.
 * Deleted items never count.
 */
export function checkConfirmable(
  items: readonly ConfirmableItem[],
  warnings: readonly OpenWarning[],
): ConfirmationBlock | null {
  const active = items.filter((item) => !item.deleted);
  if (active.length === 0) {
    return { code: 'LIST_EMPTY', items: [], warnings: [], pendingCount: 0 };
  }
  const flagged = active
    .map((item) => {
      const problems: ItemProblem[] = [];
      if (hasOpenReasons(item.reasons)) problems.push('OPEN_REASONS');
      if (item.description.trim() === '') problems.push('MISSING_DESCRIPTION');
      if (item.quantity === null) problems.push('MISSING_QUANTITY');
      return { id: item.id, position: item.position, problems };
    })
    .filter((entry) => entry.problems.length > 0)
    .sort((a, b) => a.position - b.position);
  if (flagged.length === 0 && warnings.length === 0) return null;
  return {
    code: 'CONFIRMATION_BLOCKED',
    items: flagged,
    warnings: [...warnings],
    pendingCount: flagged.length + warnings.length,
  };
}

export interface ListSummary {
  itemCount: number;
  needsReviewCount: number;
  /** "30 ítems, 3 requieren revisión" (HU-019). */
  label: string;
}

/** Summary of a processed list: active items and those still needing review. */
export function summarize(items: readonly ConfirmableItem[]): ListSummary {
  const active = items.filter((item) => !item.deleted);
  const needsReviewCount = active.filter((item) =>
    hasOpenReasons(item.reasons),
  ).length;
  const noun = active.length === 1 ? 'ítem' : 'ítems';
  const label =
    needsReviewCount === 0
      ? `${active.length} ${noun}, ninguno requiere revisión`
      : `${active.length} ${noun}, ${needsReviewCount} ${
          needsReviewCount === 1 ? 'requiere' : 'requieren'
        } revisión`;
  return { itemCount: active.length, needsReviewCount, label };
}
