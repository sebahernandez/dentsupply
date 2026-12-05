import { D, decimalString } from './decimal.js';
import type { Leftover, PackFacts, RequestedUnit } from './types.js';

export type PackComputation =
  { ok: true; packs: string; leftover: Leftover | null } | { ok: false };

/**
 * Whole packs needed for the requested quantity (HU-044), rounding UP:
 *  - the item asks for packs of the offer's own type ("2 cajas" and the offer
 *    is a caja): that quantity, rounded up to a whole pack;
 *  - the item asks for units ("30 u", or the offer's unit type) and the offer
 *    declares its units per pack: ceil(quantity / unitsPerPack) with the
 *    leftover units shown;
 *  - anything else (measures, another pack type, unknown units per pack, no
 *    unit written) is not comparable. Nothing is ever assumed to be 1.
 */
export function computePacks(
  quantity: string,
  requested: RequestedUnit | null,
  pack: PackFacts,
): PackComputation {
  if (requested === null || requested.kind !== 'PACKAGING')
    return { ok: false };
  let amount;
  try {
    amount = new D(quantity);
  } catch {
    return { ok: false };
  }
  if (!amount.isFinite() || !amount.gt(0)) return { ok: false };

  if (pack.packType !== null && requested.canonical === pack.packType) {
    return { ok: true, packs: decimalString(amount.ceil()), leftover: null };
  }

  const countsUnits =
    requested.canonical === 'unidad' ||
    (pack.unitType !== null && requested.canonical === pack.unitType);
  const perPack = pack.unitsPerPack;
  if (!countsUnits || perPack === null || !Number.isInteger(perPack)) {
    return { ok: false };
  }
  if (perPack <= 0) return { ok: false };
  const packs = amount.div(perPack).ceil();
  const leftover = packs.times(perPack).minus(amount);
  return {
    ok: true,
    packs: decimalString(packs),
    leftover: leftover.gt(0)
      ? { amount: decimalString(leftover), unit: requested.canonical }
      : null,
  };
}
