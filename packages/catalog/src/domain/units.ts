import { D, decimalToString, type DecimalValue } from './decimal.js';
import type { BaseUnit } from './types.js';

interface UnitDef {
  base: BaseUnit;
  /** Exact factor to the base unit, as a decimal string. */
  factor: string;
}

/** Unit tokens (already folded: lowercase, no accents) and their conversion. */
const UNITS: Record<string, UnitDef> = {
  mg: { base: 'G', factor: '0.001' },
  mgs: { base: 'G', factor: '0.001' },
  g: { base: 'G', factor: '1' },
  gr: { base: 'G', factor: '1' },
  grs: { base: 'G', factor: '1' },
  gramo: { base: 'G', factor: '1' },
  gramos: { base: 'G', factor: '1' },
  kg: { base: 'G', factor: '1000' },
  kgs: { base: 'G', factor: '1000' },
  kilo: { base: 'G', factor: '1000' },
  kilos: { base: 'G', factor: '1000' },
  kilogramo: { base: 'G', factor: '1000' },
  kilogramos: { base: 'G', factor: '1000' },
  ul: { base: 'ML', factor: '0.001' },
  μl: { base: 'ML', factor: '0.001' },
  ml: { base: 'ML', factor: '1' },
  mls: { base: 'ML', factor: '1' },
  cc: { base: 'ML', factor: '1' },
  cm3: { base: 'ML', factor: '1' },
  cl: { base: 'ML', factor: '10' },
  dl: { base: 'ML', factor: '100' },
  l: { base: 'ML', factor: '1000' },
  lt: { base: 'ML', factor: '1000' },
  lts: { base: 'ML', factor: '1000' },
  litro: { base: 'ML', factor: '1000' },
  litros: { base: 'ML', factor: '1000' },
  mm: { base: 'MM', factor: '1' },
  cm: { base: 'MM', factor: '10' },
  m: { base: 'MM', factor: '1000' },
  mt: { base: 'MM', factor: '1000' },
  mts: { base: 'MM', factor: '1000' },
  metro: { base: 'MM', factor: '1000' },
  metros: { base: 'MM', factor: '1000' },
};

/** True when the (already folded) token is a convertible measure unit. */
export function isKnownUnitToken(token: string): boolean {
  return Object.hasOwn(UNITS, token);
}

/** Regex alternation of every unit token, longest first. */
export const UNIT_ALTERNATION = Object.keys(UNITS)
  .sort((a, b) => b.length - a.length)
  .join('|');

export interface Quantity {
  value: string;
  unit: BaseUnit;
}

/**
 * Converts an amount in a known unit token to its base unit with exact decimal
 * arithmetic. Returns null for an unknown unit token.
 */
export function toBaseUnit(
  amount: DecimalValue,
  unitToken: string,
): Quantity | null {
  const def = UNITS[unitToken];
  if (!def) return null;
  return {
    value: decimalToString(amount.times(new D(def.factor))),
    unit: def.base,
  };
}

/**
 * Parses a decimal number written with a comma or a dot ("1,8", "1.8"), with
 * optional thousands separators ("1.000", "1.000,5"). Returns null when the
 * reading is ambiguous (for a measure, "1.800" could be 1.8 or 1800).
 * With `integerOnly`, "1.000" is read as one thousand (counts are never
 * fractional) and any fraction makes the number invalid.
 */
export function parseDecimalToken(
  token: string,
  options: { integerOnly?: boolean } = {},
): DecimalValue | null {
  const integerOnly = options.integerOnly === true;
  if (/^\d+$/.test(token)) return new D(token);

  const hasDot = token.includes('.');
  const hasComma = token.includes(',');
  const thousands = (sep: string) =>
    new RegExp(`^[1-9]\\d{0,2}(\\${sep}\\d{3})+$`).test(token);

  if (hasDot && hasComma) {
    const decimalSep =
      token.lastIndexOf('.') > token.lastIndexOf(',') ? '.' : ',';
    const groupSep = decimalSep === '.' ? ',' : '.';
    const [intPart, fracPart, ...rest] = token.split(decimalSep);
    if (rest.length > 0 || intPart === undefined || fracPart === undefined)
      return null;
    if (!/^\d+$/.test(fracPart)) return null;
    const groupedOk = new RegExp(`^[1-9]\\d{0,2}(\\${groupSep}\\d{3})+$`).test(
      intPart,
    );
    if (!groupedOk) return null;
    if (integerOnly) return null;
    return new D(`${intPart.split(groupSep).join('')}.${fracPart}`);
  }

  if (hasComma || hasDot) {
    const sep = hasComma ? ',' : '.';
    const parts = token.split(sep);
    if (
      parts.length === 2 &&
      /^\d+$/.test(parts[0] ?? '') &&
      /^\d+$/.test(parts[1] ?? '')
    ) {
      const [intPart = '', fracPart = ''] = parts;
      // "1.000": thousands for counts, ambiguous for measures.
      if (sep === '.' && thousands('.') && fracPart.length === 3) {
        return integerOnly ? new D(intPart + fracPart) : null;
      }
      if (integerOnly) return null;
      return new D(`${intPart}.${fracPart}`);
    }
    // 1.000.000 style grouping.
    if (parts.length > 2 && thousands(sep)) {
      return new D(parts.join(''));
    }
  }
  return null;
}
