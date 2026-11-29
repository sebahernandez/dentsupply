'use client';

import type { ListItemView } from '@/lib/api/types';
import type { ItemActions } from './item-actions';
import { ItemCard } from './item-card';

/**
 * All the items of a list (HU-019, HU-020), with the flagged ones highlighted
 * and an optional filter that shows only those needing review.
 */
export function ItemList({
  items,
  summaryLabel,
  onlyNeedsReview,
  onToggleFilter,
  actions,
  editable,
  emptyMessage,
}: {
  items: ListItemView[];
  summaryLabel: string;
  onlyNeedsReview: boolean;
  onToggleFilter: (value: boolean) => void;
  actions: ItemActions | null;
  editable: boolean;
  emptyMessage: string;
}) {
  const shown = onlyNeedsReview
    ? items.filter((item) => item.needsReview)
    : items;
  return (
    <section
      className="grid gap-3"
      aria-labelledby="items-heading"
      data-testid="items-section"
    >
      <h2 id="items-heading" className="font-heading text-lg">
        Ítems de la lista
      </h2>
      <p
        role="status"
        aria-live="polite"
        className="text-sm"
        data-testid="items-summary"
      >
        {summaryLabel}
      </p>
      <label className="flex w-fit items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={onlyNeedsReview}
          onChange={(event) => onToggleFilter(event.currentTarget.checked)}
        />
        Mostrar solo los que requieren revisión
      </label>
      {items.length === 0 ? (
        <p
          className="rounded-xl border p-6 text-sm text-muted-foreground"
          data-testid="items-empty"
        >
          {emptyMessage}
        </p>
      ) : shown.length === 0 ? (
        <p
          className="rounded-xl border p-6 text-sm text-muted-foreground"
          data-testid="items-none-to-review"
        >
          Ningún ítem requiere revisión.
        </p>
      ) : (
        <ul className="grid gap-3" aria-label="Ítems">
          {shown.map((item) => (
            <ItemCard
              key={item.id}
              item={item}
              actions={actions}
              editable={editable}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
