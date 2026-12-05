import { D, decimalString, positivePrice } from './decimal.js';
import { computePacks } from './pack-math.js';
import {
  COMPARISON_CURRENCY,
  STALE_AFTER_MS,
  type ApprovalLevel,
  type ItemEvaluation,
  type NoWinnerReason,
  type OfferFacts,
  type OfferStatus,
  type ParticipatingOffer,
  type RequestedUnit,
  type VariantFacts,
} from './types.js';

/** An item of the confirmed version with the offers its search stored. */
export interface RawItem {
  itemId: string;
  position: number;
  description: string;
  quantity: string;
  unit: string | null;
  requestedUnit: RequestedUnit | null;
  searchState: 'SEARCHED' | 'NOT_SEARCHED';
  /** Variants of the stored page that brought offers (HU-044). */
  variants: VariantFacts[];
  /** Every offer of the stored search (eligible or not). */
  offers: OfferFacts[];
}

/** An approval the owner gave for one offer of one item (HU-046). */
export interface ApprovalFacts {
  approvalId: string;
  itemId: string;
  publicationId: string;
}

/** A variant the owner accepted for one item (HU-044, HU-046 lifecycle). */
export interface VariantChoiceFacts {
  choiceId: string;
  itemId: string;
  variantId: string;
}

/** Level of an offer that needs an approval (an EXACT one never does). */
export const approvalLevelOf = (
  level: Exclude<OfferFacts['level'], 'EXACT'>,
): ApprovalLevel => (level === null ? 'UNCLASSIFIED' : level);

const byName = (a: string, b: string): number => {
  const fold = (value: string) =>
    value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const x = fold(a);
  const y = fold(b);
  return x < y ? -1 : x > y ? 1 : a < b ? -1 : a > b ? 1 : 0;
};

/** Supplier name order used by every tie-break: deterministic and accent-blind. */
export const compareNames = byName;

export const isOutdated = (offer: OfferFacts, now: Date): boolean => {
  if (offer.stale) return true;
  if (offer.verifiedAt === null) return true;
  const verified = Date.parse(offer.verifiedAt);
  return Number.isNaN(verified) || now.getTime() - verified > STALE_AFTER_MS;
};

function statusAndCost(
  offer: OfferFacts,
  quantity: string,
  requested: RequestedUnit | null,
): Pick<ParticipatingOffer, 'status' | 'packs' | 'cost' | 'leftover'> {
  const computation = computePacks(quantity, requested, offer.pack);
  const packs = computation.ok ? computation.packs : null;
  const leftover = computation.ok ? computation.leftover : null;
  const price = positivePrice(offer.price);
  let status: OfferStatus;
  if (price === null) status = 'PRICE_ON_REQUEST';
  else if (offer.currency?.toUpperCase() !== COMPARISON_CURRENCY)
    status = 'OTHER_CURRENCY';
  else if (!computation.ok) status = 'UNIT_NOT_COMPARABLE';
  else status = 'COMPUTED';
  const cost =
    status === 'COMPUTED' && price !== null && packs !== null
      ? decimalString(price.times(new D(packs)))
      : null;
  return { status, packs, cost, leftover };
}

/**
 * HU-043/HU-044/HU-046: decides which offers of an item take part (EXACT ones
 * and the ones the owner approved for THIS item), computes their costs, and
 * keeps only counts for the rest. Pure: the same inputs always give the same
 * evaluation.
 */
export function evaluateItem(
  item: RawItem,
  approvals: readonly ApprovalFacts[],
  now: Date,
  variantChoices: readonly VariantChoiceFacts[] = [],
): ItemEvaluation {
  // HU-044: one variant needs no choice. With several, only the chosen
  // variants that still appear take part; a choice that vanished has no
  // effect. Offers outside any variant (unclassified, alternatives) keep
  // following only the HU-046 approval rules, but never while the item waits
  // for a choice.
  const choices = variantChoices.filter((c) => c.itemId === item.itemId);
  const presentVariants = new Set(item.variants.map((v) => v.variantId));
  const multiple = item.variants.length > 1;
  const effective = new Set(
    choices
      .filter((c) => presentVariants.has(c.variantId))
      .map((c) => c.variantId),
  );
  const choiceRequired =
    item.searchState === 'SEARCHED' && multiple && effective.size === 0;
  let notChosenVariant = 0;
  const approvalByPublication = new Map(
    approvals
      .filter((a) => a.itemId === item.itemId)
      .map((a) => [a.publicationId, a] as const),
  );
  const offers: ParticipatingOffer[] = [];
  const byLevel: Record<ApprovalLevel, number> = {
    POSSIBLE: 0,
    ALTERNATIVE: 0,
    UNCLASSIFIED: 0,
  };
  const available: ItemEvaluation['nonParticipating']['availableToApprove'] =
    [];
  for (const offer of item.offers) {
    if (
      multiple &&
      (choiceRequired ||
        (offer.variantId !== null && !effective.has(offer.variantId)))
    ) {
      notChosenVariant += 1;
      continue;
    }
    const approval = approvalByPublication.get(offer.publicationId);
    if (offer.level !== 'EXACT' && approval === undefined) {
      const level = approvalLevelOf(offer.level);
      byLevel[level] += 1;
      available.push({
        publicationId: offer.publicationId,
        level,
        title: offer.title,
        supplierName: offer.supplierName,
      });
      continue;
    }
    offers.push({
      ...offer,
      stale: isOutdated(offer, now),
      ...statusAndCost(offer, item.quantity, item.requestedUnit),
      approved: offer.level !== 'EXACT',
      approvalId:
        offer.level === 'EXACT' ? null : (approval?.approvalId ?? null),
    });
  }
  offers.sort(
    (a, b) =>
      byName(a.supplierName, b.supplierName) ||
      (a.publicationId < b.publicationId
        ? -1
        : a.publicationId > b.publicationId
          ? 1
          : 0),
  );
  available.sort(
    (a, b) =>
      byName(a.supplierName, b.supplierName) ||
      (a.publicationId < b.publicationId ? -1 : 1),
  );
  const present = new Set(item.offers.map((o) => o.publicationId));
  return {
    itemId: item.itemId,
    position: item.position,
    description: item.description,
    quantity: item.quantity,
    unit: item.unit,
    searchState: item.searchState,
    variantCount: item.variants.length,
    variants: item.variants.map((v) => ({
      ...v,
      chosen: multiple && effective.has(v.variantId),
    })),
    variantChoice: {
      required: choiceRequired,
      chosen: item.variants
        .filter((v) => multiple && effective.has(v.variantId))
        .map((v) => v.variantId),
      unavailable: choices
        .filter((c) => !presentVariants.has(c.variantId))
        .map((c) => ({ choiceId: c.choiceId, variantId: c.variantId })),
    },
    offers,
    nonParticipating: {
      count: available.length,
      reason: 'NOT_APPROVED',
      notChosenVariant,
      byLevel,
      availableToApprove: available,
    },
    approvalsUnavailable: approvals
      .filter((a) => a.itemId === item.itemId && !present.has(a.publicationId))
      .map((a) => ({
        approvalId: a.approvalId,
        publicationId: a.publicationId,
      })),
  };
}

/**
 * Why an item has no (priced) winner (HU-044), in the order the spec lists
 * them. Null when at least one offer competes.
 */
export function noWinnerReason(item: ItemEvaluation): NoWinnerReason | null {
  if (item.searchState === 'NOT_SEARCHED') return 'NOT_SEARCHED';
  if (item.variantChoice.required) return 'CHOOSE_VARIANT';
  if (item.offers.some((o) => o.status === 'COMPUTED')) return null;
  if (item.offers.length === 0) {
    return item.nonParticipating.count > 0 ? 'ONLY_UNAPPROVED' : 'NO_RESULTS';
  }
  if (item.offers.some((o) => o.status === 'UNIT_NOT_COMPARABLE'))
    return 'UNIT_NOT_COMPARABLE';
  if (item.offers.some((o) => o.status === 'PRICE_ON_REQUEST'))
    return 'PRICE_ON_REQUEST';
  return 'OTHER_CURRENCY_ONLY';
}

/** Offers that cover the item for HU-045 (even unpriced or uncomputable). */
export const covers = (offer: ParticipatingOffer): boolean =>
  offer.status !== 'OTHER_CURRENCY';

/**
 * HU-044 ordering: lowest total cost; then the most recently verified; then
 * confirmed stock; then supplier name; publication id as the final, stable
 * tie-break. Only COMPUTED offers are comparable.
 */
export function compareOffers(
  a: ParticipatingOffer,
  b: ParticipatingOffer,
): number {
  const costA = new D(a.cost ?? '0');
  const costB = new D(b.cost ?? '0');
  const byCost = costA.comparedTo(costB);
  if (byCost !== 0) return byCost;
  const seenA =
    a.verifiedAt === null ? Number.NEGATIVE_INFINITY : Date.parse(a.verifiedAt);
  const seenB =
    b.verifiedAt === null ? Number.NEGATIVE_INFINITY : Date.parse(b.verifiedAt);
  if (seenA !== seenB && !Number.isNaN(seenA - seenB))
    return seenB > seenA ? 1 : -1;
  const stockA = a.stock.state === 'CONFIRMED' ? 1 : 0;
  const stockB = b.stock.state === 'CONFIRMED' ? 1 : 0;
  if (stockA !== stockB) return stockB - stockA;
  return (
    byName(a.supplierName, b.supplierName) ||
    (a.publicationId < b.publicationId
      ? -1
      : a.publicationId > b.publicationId
        ? 1
        : 0)
  );
}

/** The best COMPUTED offer among `offers`, or null. */
export function bestComputed(
  offers: readonly ParticipatingOffer[],
): ParticipatingOffer | null {
  let best: ParticipatingOffer | null = null;
  for (const offer of offers) {
    if (offer.status !== 'COMPUTED') continue;
    if (best === null || compareOffers(offer, best) < 0) best = offer;
  }
  return best;
}
