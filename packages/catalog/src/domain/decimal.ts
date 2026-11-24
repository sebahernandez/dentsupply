import { Decimal } from 'decimal.js';

/**
 * Decimal arithmetic used by the catalog. 40 significant digits is far beyond
 * any price or measure, so a single division is never rounded in practice for
 * the values we handle (and never rounded before the final result).
 */
export const D = Decimal.clone({
  precision: 40,
  rounding: Decimal.ROUND_HALF_UP,
});
export type DecimalValue = InstanceType<typeof D>;

/** Canonical plain-notation string (no exponent, no trailing zeros). */
export function decimalToString(value: DecimalValue): string {
  return value.toFixed();
}
