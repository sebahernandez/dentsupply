import { D } from './decimal.js';
import type { BaseUnit, NeedsReviewReason } from './types.js';
import {
  UNIT_ALTERNATION,
  isKnownUnitToken,
  parseDecimalToken,
  toBaseUnit,
} from './units.js';

/**
 * Deterministic parser for Spanish dental product titles ("Caja 50 carpules
 * 1,8 ml", "x50", "Jeringa 4 g"). No AI, no guessing: anything undeclared
 * stays null and anything contradictory is reported as ambiguous.
 */
export interface Presentation {
  packType: string | null;
  unitsPerPack: number | null;
  unitType: string | null;
  /** Exact decimal string in the base unit, e.g. "1.8". */
  contentPerUnit: string | null;
  contentUnit: BaseUnit | null;
  needsReview: NeedsReviewReason[];
}

const MAX_UNITS_PER_PACK = 1_000_000;

type WordKind = 'OUTER' | 'UNIT' | 'DUAL' | 'GENERIC';

interface WordDef {
  canonical: string;
  kind: WordKind;
  /** Regex source over folded text (accents removed, lowercase). */
  pattern: string;
}

const WORDS: WordDef[] = [
  { canonical: 'caja', kind: 'OUTER', pattern: 'cajas?' },
  { canonical: 'pack', kind: 'OUTER', pattern: 'packs?' },
  { canonical: 'paquete', kind: 'OUTER', pattern: 'paquetes?' },
  { canonical: 'estuche', kind: 'OUTER', pattern: 'estuches?' },
  { canonical: 'display', kind: 'OUTER', pattern: 'displays?' },
  { canonical: 'blister', kind: 'OUTER', pattern: 'blisters?' },
  { canonical: 'carpule', kind: 'UNIT', pattern: 'carpules?' },
  { canonical: 'jeringa', kind: 'UNIT', pattern: 'jeringas?' },
  { canonical: 'cápsula', kind: 'UNIT', pattern: 'capsulas?|caps' },
  { canonical: 'ampolla', kind: 'UNIT', pattern: 'ampollas?' },
  { canonical: 'aguja', kind: 'UNIT', pattern: 'agujas?' },
  { canonical: 'bolsa', kind: 'DUAL', pattern: 'bolsas?' },
  { canonical: 'frasco', kind: 'DUAL', pattern: 'frascos?' },
  { canonical: 'sobre', kind: 'DUAL', pattern: 'sobres?' },
  { canonical: 'rollo', kind: 'DUAL', pattern: 'rollos?' },
  { canonical: 'tubo', kind: 'DUAL', pattern: 'tubos?' },
  { canonical: 'bote', kind: 'DUAL', pattern: 'botes?' },
  { canonical: 'botella', kind: 'DUAL', pattern: 'botellas?' },
  {
    canonical: 'unidad',
    kind: 'GENERIC',
    pattern: 'unidad(?:es)?|unids?|unds?|uds?|un|u|piezas?|pzas?|pzs?|pz',
  },
];

const SPECIFIC_WORDS = WORDS.filter((w) => w.kind !== 'GENERIC');
const WORD_ALTERNATION = WORDS.map((w) => `(?:${w.pattern})`).join('|');
const SPECIFIC_ALTERNATION = SPECIFIC_WORDS.map((w) => `(?:${w.pattern})`).join(
  '|',
);

// Number token: digits with optional . or , groups ("50", "1,8", "1.000").
const NUM = String.raw`\d+(?:[.,]\d+)*`;
const X = String.raw`[x×]`;
// A unit token is not followed by letters/digits, nor by "/<unit>" (which would
// make it a concentration such as "20 mg/ml", not a content).
const UNIT_END = String.raw`(?![a-zμ0-9])(?!\s*/\s*(?:${UNIT_ALTERNATION})(?![a-zμ0-9]))`;
const WORD_END = String.raw`(?![a-z0-9])`;

function fold(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase();
}

function wordFrom(text: string): WordDef | undefined {
  return WORDS.find((w) => new RegExp(`^(?:${w.pattern})$`).test(text));
}

interface CountCandidate {
  /** Null when the number itself is ambiguous or not a valid count. */
  value: number | null;
  word: WordDef | undefined;
}

interface MeasureCandidate {
  /** Null when the number or unit reading is ambiguous. */
  quantity: { value: string; unit: BaseUnit } | null;
}

export function parsePresentation(
  title: string | null | undefined,
): Presentation {
  let work = fold(title ?? '');
  const counts: CountCandidate[] = [];
  const measures: MeasureCandidate[] = [];
  const mentions: WordDef[] = [];

  const mask = (match: RegExpMatchArray) => {
    const start = match.index ?? 0;
    work =
      work.slice(0, start) +
      ' '.repeat(match[0].length) +
      work.slice(start + match[0].length);
  };
  // Collects every match of a pattern over the current text, then masks them,
  // so later steps never read the same characters twice.
  const consume = (
    pattern: string,
    handler: (match: RegExpMatchArray) => void,
  ) => {
    const matches = [...work.matchAll(new RegExp(pattern, 'g'))];
    for (const match of matches) handler(match);
    for (const match of matches) mask(match);
  };

  const addCount = (token: string | undefined, word?: string) => {
    const parsed =
      token === undefined
        ? null
        : parseDecimalToken(token, { integerOnly: true });
    const value =
      parsed !== null &&
      parsed.isInteger() &&
      parsed.gt(0) &&
      parsed.lte(MAX_UNITS_PER_PACK)
        ? parsed.toNumber()
        : null;
    const def = word === undefined ? undefined : wordFrom(word);
    counts.push({ value, word: def });
  };
  const addMeasure = (
    token: string | undefined,
    unitToken: string | undefined,
  ) => {
    const amount = token === undefined ? null : parseDecimalToken(token);
    const converted =
      amount !== null && unitToken !== undefined && amount.gt(0)
        ? toBaseUnit(amount, unitToken)
        : null;
    // The column holds numeric(24, 8): anything finer is not stored inexactly.
    const fits =
      converted !== null && new D(converted.value).decimalPlaces() <= 8;
    measures.push({ quantity: fits ? converted : null });
  };

  // 1. "50 x 1,8 ml": count times measure.
  consume(
    String.raw`(?<![a-z0-9.,])(${NUM})\s*${X}\s*(${NUM})\s*(${UNIT_ALTERNATION})${UNIT_END}`,
    (m) => {
      addCount(m[1]);
      addMeasure(m[2], m[3]);
    },
  );
  // 2. Measures: "1,8 ml", "4gr", "10 cm".
  consume(
    String.raw`(?<![a-z0-9.,])(${NUM})\s*(${UNIT_ALTERNATION})${UNIT_END}`,
    (m) => addMeasure(m[1], m[2]),
  );
  // 3. "10 x 5": two counts that multiply; never resolved, so both are kept.
  consume(
    String.raw`(?<![a-z0-9.,])(${NUM})\s*${X}\s*(${NUM})(?![a-z0-9.,])`,
    (m) => {
      addCount(m[1]);
      addCount(m[2]);
    },
  );
  // 4. "caja de 50", "pack x 10 unidades".
  consume(
    String.raw`\b(${SPECIFIC_ALTERNATION})${WORD_END}\s*(?:de|con|por|${X})\s*(${NUM})(?:\s*(${WORD_ALTERNATION})${WORD_END})?`,
    (m) => {
      const outer = m[1] === undefined ? undefined : wordFrom(m[1]);
      if (outer) mentions.push(outer);
      addCount(m[2], m[3]);
      const inner = m[3] === undefined ? undefined : wordFrom(m[3]);
      if (inner) mentions.push(inner);
    },
  );
  // 5. "50 carpules", "100 unidades".
  consume(
    String.raw`(?<![a-z0-9.,])(${NUM})\s*(${WORD_ALTERNATION})${WORD_END}`,
    (m) => {
      addCount(m[1], m[2]);
      const word = m[2] === undefined ? undefined : wordFrom(m[2]);
      if (word) mentions.push(word);
    },
  );
  // 6. "x50", "x 100 unidades".
  consume(
    String.raw`(?<![a-z0-9])${X}\s*(${NUM})(?![a-z0-9.,])(?:\s*(${WORD_ALTERNATION})${WORD_END})?`,
    (m) => {
      addCount(m[1], m[2]);
      const word = m[2] === undefined ? undefined : wordFrom(m[2]);
      if (word) mentions.push(word);
    },
  );
  // Remaining standalone packaging words ("caja", "jeringa") in order.
  const remaining = [
    ...work.matchAll(
      new RegExp(
        String.raw`(?<![a-z0-9])(${SPECIFIC_ALTERNATION})${WORD_END}`,
        'g',
      ),
    ),
  ];
  for (const match of remaining) {
    const word = match[1] === undefined ? undefined : wordFrom(match[1]);
    if (word) mentions.push(word);
  }

  let ambiguous = false;

  // ---- Content per unit -------------------------------------------------
  let contentPerUnit: string | null = null;
  let contentUnit: BaseUnit | null = null;
  if (measures.length > 0) {
    const known = measures.filter((m) => m.quantity !== null);
    const distinct = new Set(
      known.map((m) => `${m.quantity?.unit}:${m.quantity?.value}`),
    );
    if (known.length !== measures.length || distinct.size !== 1) {
      ambiguous = true;
    } else {
      const first = known[0]?.quantity;
      if (first) {
        contentPerUnit = first.value;
        contentUnit = first.unit;
      }
    }
  }

  // ---- Units per pack ---------------------------------------------------
  let unitsPerPack: number | null = null;
  let countAmbiguous = false;
  if (counts.length > 0) {
    const distinct = new Set(counts.map((c) => c.value));
    if (distinct.has(null) || distinct.size !== 1) {
      countAmbiguous = true;
      ambiguous = true;
    } else {
      unitsPerPack = counts[0]?.value ?? null;
    }
  }

  // ---- Pack type and unit type -----------------------------------------
  const seen: WordDef[] = [];
  for (const word of mentions) {
    if (
      word.kind !== 'GENERIC' &&
      !seen.some((s) => s.canonical === word.canonical)
    ) {
      seen.push(word);
    }
  }
  const hasGenericCount = counts.some((c) => c.word?.kind === 'GENERIC');
  const countWords = [
    ...new Map(
      counts
        .filter((c) => c.word !== undefined && c.word.kind !== 'GENERIC')
        .map((c) => [c.word?.canonical, c.word] as const),
    ).values(),
  ];

  let packType: string | null = null;
  let unitType: string | null = null;

  if (countAmbiguous) {
    // The count (and therefore which word is the unit) cannot be trusted; keep
    // what is stated unambiguously: a single outer container word.
    const outer = seen.filter((w) => w.kind === 'OUTER');
    packType = outer.length === 1 ? (outer[0]?.canonical ?? null) : null;
    if (outer.length > 1) ambiguous = true;
  } else if (countWords.length > 1) {
    ambiguous = true;
  } else if (countWords.length === 1) {
    const unit = countWords[0] as WordDef;
    unitType = unit.canonical;
    const rest = seen.filter((w) => w.canonical !== unit.canonical);
    if (rest.length === 1) {
      packType = rest[0]?.canonical ?? null;
    } else if (rest.length > 1) {
      const outer = rest.filter((w) => w.kind === 'OUTER');
      if (outer.length === 1) packType = outer[0]?.canonical ?? null;
      else ambiguous = true;
    }
  } else if (seen.length === 0) {
    unitType = hasGenericCount ? 'unidad' : null;
  } else if (seen.length === 1) {
    const word = seen[0] as WordDef;
    if (word.kind === 'UNIT') {
      unitType = word.canonical;
      // "Jeringa 4 g": the item itself; with a known count it is the unit.
      packType = unitsPerPack === null ? word.canonical : null;
    } else {
      packType = word.canonical;
      unitType = hasGenericCount ? 'unidad' : null;
    }
  } else {
    const outer = seen.filter((w) => w.kind === 'OUTER');
    const others = seen.filter((w) => w.kind !== 'OUTER');
    if (
      outer.length === 1 &&
      others.length === 1 &&
      others[0]?.kind === 'UNIT'
    ) {
      packType = outer[0]?.canonical ?? null;
      unitType = others[0]?.canonical ?? null;
    } else {
      ambiguous = true;
    }
  }

  const needsReview: NeedsReviewReason[] = [];
  if (unitsPerPack === null && counts.length === 0) {
    needsReview.push('UNKNOWN_PACK_SIZE');
  }
  if (ambiguous) needsReview.push('AMBIGUOUS_PRESENTATION');

  return {
    packType,
    unitsPerPack,
    unitType,
    contentPerUnit,
    contentUnit,
    needsReview,
  };
}

export interface RecognizedUnit {
  /** Canonical packaging word ("caja") or the folded measure token ("kg"). */
  canonical: string;
  kind: 'PACKAGING' | 'MEASURE';
}

/**
 * Recognizes a unit written on its own (a "Unidad" column, "cajas", "kg")
 * with the same packaging words and measure tokens HU-025 uses to read titles.
 * Returns null when the text is not a known unit: callers must leave the
 * field empty instead of guessing.
 */
export function recognizeUnit(
  text: string | null | undefined,
): RecognizedUnit | null {
  const folded = fold(text ?? '')
    .trim()
    .replace(/\.$/, '');
  if (folded === '') return null;
  const word = wordFrom(folded);
  if (word) return { canonical: word.canonical, kind: 'PACKAGING' };
  if (isKnownUnitToken(folded)) return { canonical: folded, kind: 'MEASURE' };
  return null;
}
