import { Decimal } from 'decimal.js';

/** Exact decimal arithmetic for money: never a JavaScript number. */
export const D = Decimal.clone({
  precision: 40,
  rounding: Decimal.ROUND_HALF_UP,
});
export type DecimalValue = InstanceType<typeof D>;

export const decimalString = (value: DecimalValue): string => value.toFixed();

/** A strictly positive price, or null (absent, zero, negative or garbage). */
export function positivePrice(raw: string | null): DecimalValue | null {
  if (raw === null) return null;
  try {
    const value = new D(raw);
    return value.isFinite() && value.gt(0) ? value : null;
  } catch {
    return null;
  }
}
