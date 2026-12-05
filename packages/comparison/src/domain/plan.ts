import { D, decimalString } from './decimal.js';
import { noWinnerReason } from './evaluate.js';
import {
  SHIPPING_TO_CONFIRM,
  type ItemEvaluation,
  type ParticipatingOffer,
  type Plan,
  type PlanLine,
  type PlanWarning,
  type SupplierSubtotal,
  type TaxStatus,
} from './types.js';

/**
 * Builds the result of assigning one offer (or none) to each item
 * (HU-044/HU-047): coverage, supplier count, subtotals per supplier and the
 * known total. Both strategies and every edit of a selection go through here,
 * so the same rules (exact money, no shipping, no tax rate) always apply.
 *
 * `picks[itemId]` is a publication id of the item's participating offers, or
 * null/absent for "not assigned". A pick that is not among them is ignored by
 * the caller's validation; here it simply leaves the item unassigned.
 */
export function buildPlan(
  items: readonly ItemEvaluation[],
  picks: Readonly<Record<string, string | null | undefined>>,
): Plan {
  const lines: PlanLine[] = [];
  const bySupplier = new Map<
    string,
    {
      name: string;
      items: number;
      priced: number;
      unpriced: number;
      sum: InstanceType<typeof D>;
    }
  >();
  let total = new D(0);
  let costed = 0;
  let unpriced = 0;
  let missing = 0;
  let staleLines = 0;
  const taxStatuses = new Set<TaxStatus>();

  const ordered = [...items].sort((a, b) => a.position - b.position);
  for (const item of ordered) {
    const pick = picks[item.itemId] ?? null;
    const offer: ParticipatingOffer | undefined =
      pick === null
        ? undefined
        : item.offers.find((o) => o.publicationId === pick);
    if (!offer) {
      missing += 1;
      lines.push({
        itemId: item.itemId,
        position: item.position,
        publicationId: null,
        supplierId: null,
        supplierName: null,
        status: null,
        packs: null,
        cost: null,
        leftover: null,
        taxStatus: null,
        stale: false,
        unassignedReason: noWinnerReason(item) ?? 'LEFT_UNASSIGNED',
      });
      continue;
    }
    const entry = bySupplier.get(offer.supplierId) ?? {
      name: offer.supplierName,
      items: 0,
      priced: 0,
      unpriced: 0,
      sum: new D(0),
    };
    entry.items += 1;
    if (offer.cost !== null) {
      entry.priced += 1;
      entry.sum = entry.sum.plus(offer.cost);
      total = total.plus(offer.cost);
      costed += 1;
      taxStatuses.add(offer.taxStatus);
      if (offer.stale) staleLines += 1;
    } else {
      entry.unpriced += 1;
      unpriced += 1;
    }
    bySupplier.set(offer.supplierId, entry);
    lines.push({
      itemId: item.itemId,
      position: item.position,
      publicationId: offer.publicationId,
      supplierId: offer.supplierId,
      supplierName: offer.supplierName,
      status: offer.status,
      packs: offer.packs,
      cost: offer.cost,
      leftover: offer.leftover,
      taxStatus: offer.taxStatus,
      stale: offer.stale,
      unassignedReason: null,
    });
  }

  const suppliers: SupplierSubtotal[] = [...bySupplier.entries()]
    .map(([supplierId, entry]) => ({
      supplierId,
      supplierName: entry.name,
      itemCount: entry.items,
      pricedItems: entry.priced,
      unpricedItems: entry.unpriced,
      subtotal: decimalString(entry.sum),
      shipping: SHIPPING_TO_CONFIRM,
    }))
    .sort((a, b) =>
      a.supplierName < b.supplierName
        ? -1
        : a.supplierName > b.supplierName
          ? 1
          : a.supplierId < b.supplierId
            ? -1
            : 1,
    );

  const warnings: PlanWarning[] = [];
  if (missing > 0 || unpriced > 0) {
    warnings.push({
      code: 'INCOMPLETE_TOTAL',
      missingItems: missing,
      unpricedItems: unpriced,
    });
  }
  if (staleLines > 0)
    warnings.push({ code: 'STALE_PRICES', lines: staleLines });
  if (taxStatuses.size > 1) {
    warnings.push({
      code: 'MIXED_TAX',
      statuses: [...taxStatuses].sort(),
    });
  }
  const notSearched = items.filter(
    (i) => i.searchState === 'NOT_SEARCHED',
  ).length;
  if (notSearched > 0)
    warnings.push({ code: 'NOT_SEARCHED', items: notSearched });

  return {
    lines,
    suppliers,
    coverage: { covered: items.length - missing, total: items.length },
    supplierCount: suppliers.length,
    knownTotal: decimalString(total),
    costedItems: costed,
    warnings,
  };
}
