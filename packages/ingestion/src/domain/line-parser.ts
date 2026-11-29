import { recognizeUnit } from '@dentsupply/catalog';
import { parseQuantityNumber } from './quantity.js';

export interface ParsedLine {
  description: string;
  /** Exact decimal string, or null when missing / ambiguous. */
  quantity: string | null;
  /** The unit word exactly as written next to the quantity, if any. */
  unitText: string | null;
  quantityIssue: 'MISSING' | 'AMBIGUOUS' | null;
  /** The text that made the quantity ambiguous, as written. */
  ambiguousText: string | null;
}

const NUM = String.raw`\d+(?:[.,]\d+)*`;
const WORD = String.raw`[\p{L}.]+`;
const X = String.raw`[x×]`;

/** Leading list markers: bullets and "1." / "1)" numbering. */
const LEADING_MARKER = /^(?:[-•*–—·]+\s+|\d{1,3}[.)]\s+)/u;

/** "3 x guantes nitrilo M", "3x guantes". */
const LEADING_TIMES = new RegExp(
  String.raw`^(${NUM})\s*${X}\s*(?=\S)(.+)$`,
  'iu',
);
/** "guantes nitrilo M - 3 cajas", "guantes nitrilo M: 3". */
const TRAILING_AFTER_SEPARATOR = new RegExp(
  String.raw`^(.*\S)\s+[-–—:;]\s*(${NUM})(?:\s*(${WORD}))?$`,
  'iu',
);
/** "guantes nitrilo M cantidad: 3". */
const TRAILING_LABELED = new RegExp(
  String.raw`^(.*\S)\s+(?:cantidad|cant\.?|qty)\s*[:=]?\s*(${NUM})(?:\s*(${WORD}))?$`,
  'iu',
);
/** "2 cajas guantes nitrilo": a quantity of outer packs or units. */
const LEADING_UNIT = new RegExp(
  String.raw`^(${NUM})\s+(${WORD})\s+(?:de\s+)?(.+)$`,
  'iu',
);
/** Units that, written right after a leading number, state a quantity. */
const QUANTITY_UNITS = new Set([
  'caja',
  'pack',
  'paquete',
  'estuche',
  'display',
  'blister',
  'unidad',
]);

const RANGE =
  /(?<![\p{L}\d.,])\d+(?:[.,]\d+)?\s*[-–]\s*\d+(?:[.,]\d+)?(?![\p{L}\d.,])/u;
const FRACTION = /(?<![\p{L}\d.,])\d+\s*\/\s*\d+(?![\p{L}\d.,])/u;
const VAGUE =
  /\b(?:varios|varias|algunos|algunas|unos|unas|pocos|pocas|bastantes?|aprox\.?|aproximadamente)\b/iu;
const OR_NUMBERS = /(?<![\p{L}\d.,])\d+\s+(?:o|ó|u|ou)\s+\d+(?![\p{L}\d.,])/iu;

interface Candidate {
  description: string;
  numberToken: string;
  unitText: string | null;
}

/**
 * Reads one line of pasted text, a text PDF or OCR output (HU-018, HU-019).
 *
 * The quantity is recognized only when the line states it clearly:
 * "3 x guantes nitrilo M", "guantes nitrilo M - 3 cajas", "2 cajas de
 * guantes", "guantes cantidad: 3". Numbers that belong to the product
 * ("caja x 50", "4 g", "A2") are never read as the quantity. Two readings, a
 * range, a fraction or "varios" make it AMBIGUOUS; no signal at all is
 * MISSING. The quantity never defaults to 1.
 */
export function parseTextLine(rawLine: string): ParsedLine {
  const line = rawLine.replace(/\s+/g, ' ').trim().replace(LEADING_MARKER, '');

  const candidates: Candidate[] = [];

  const leading = LEADING_TIMES.exec(line);
  if (leading) {
    const rest = (leading[2] ?? '').trim();
    // "2 x 50 carpules": a second number makes the reading ambiguous.
    if (/^\d/.test(rest)) return ambiguous(line, line);
    candidates.push({
      description: rest,
      numberToken: leading[1] ?? '',
      unitText: null,
    });
  }
  const trailing =
    TRAILING_AFTER_SEPARATOR.exec(line) ?? TRAILING_LABELED.exec(line);
  if (trailing) {
    candidates.push({
      description: (trailing[1] ?? '').trim(),
      numberToken: trailing[2] ?? '',
      unitText: trailing[3] ?? null,
    });
  }
  const leadingUnit = LEADING_UNIT.exec(line);
  if (leadingUnit && !leading) {
    const unit = recognizeUnit(leadingUnit[2]);
    if (unit && QUANTITY_UNITS.has(unit.canonical)) {
      candidates.push({
        description: (leadingUnit[3] ?? '').trim(),
        numberToken: leadingUnit[1] ?? '',
        unitText: leadingUnit[2] ?? null,
      });
    }
  }

  if (candidates.length > 1) return ambiguous(line, line);
  const only = candidates[0];
  if (only) {
    const value = parseQuantityNumber(only.numberToken);
    if (value === null) return ambiguous(line, only.numberToken);
    return {
      description: only.description,
      quantity: value,
      unitText: only.unitText,
      quantityIssue: null,
      ambiguousText: null,
    };
  }

  const vague =
    RANGE.exec(line) ??
    FRACTION.exec(line) ??
    VAGUE.exec(line) ??
    OR_NUMBERS.exec(line);
  if (vague) return ambiguous(line, vague[0]);

  return {
    description: line,
    quantity: null,
    unitText: null,
    quantityIssue: 'MISSING',
    ambiguousText: null,
  };
}

function ambiguous(description: string, original: string): ParsedLine {
  return {
    description,
    quantity: null,
    unitText: null,
    quantityIssue: 'AMBIGUOUS',
    ambiguousText: original,
  };
}
