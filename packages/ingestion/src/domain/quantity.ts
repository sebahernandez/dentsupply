import { parseDecimalToken, recognizeUnit } from '@dentsupply/catalog';
import { MAX_QUANTITY, QUANTITY_SCALE } from './limits.js';

export type QuantityReading =
  | { kind: 'EMPTY' }
  | { kind: 'OK'; value: string; unitText: string | null }
  | { kind: 'AMBIGUOUS'; originalText: string };

/**
 * Parses a number typed or read as a quantity. Comma or dot decimals are
 * accepted ("0,5"); a reading that could be two numbers ("1.000": one or one
 * thousand) is rejected instead of guessed. Zero, negatives and anything above
 * MAX_QUANTITY are not quantities.
 */
export function parseQuantityNumber(token: string): string | null {
  const trimmed = token.trim();
  if (!/^\d[\d.,]*$/.test(trimmed)) return null;
  const parsed = parseDecimalToken(trimmed);
  if (parsed === null) return null;
  if (!parsed.gt(0) || parsed.gt(MAX_QUANTITY)) return null;
  if (parsed.decimalPlaces() > QUANTITY_SCALE) return null;
  return parsed.toFixed();
}

/**
 * Reads the content of a "Cantidad" cell. Anything that is not clearly one
 * positive number ("2-3", "1/2", "varios", "2 o 3") is AMBIGUOUS and keeps its
 * text so it can be shown; nothing is defaulted to 1.
 */
export function readQuantityCell(
  raw: string | null | undefined,
): QuantityReading {
  const text = (raw ?? '').trim();
  if (text === '') return { kind: 'EMPTY' };

  const plain = parseQuantityNumber(text);
  if (plain !== null) return { kind: 'OK', value: plain, unitText: null };

  // "3 cajas": a number followed by a known unit word.
  const withUnit = /^(\d[\d.,]*)\s*([\p{L}.]+)$/u.exec(text);
  if (withUnit) {
    const value = parseQuantityNumber(withUnit[1] ?? '');
    const unit = recognizeUnit(withUnit[2]);
    if (value !== null && unit !== null) {
      return { kind: 'OK', value, unitText: withUnit[2] ?? null };
    }
  }
  return { kind: 'AMBIGUOUS', originalText: text };
}
