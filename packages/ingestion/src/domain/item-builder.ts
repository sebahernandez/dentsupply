import { foldKey, parsePresentation, recognizeUnit } from '@dentsupply/catalog';
import {
  EMPTY_PRESENTATION,
  type ExtractedItem,
  type ItemEvidence,
  type ItemPresentation,
} from './item.js';
import { looksLikeHeaderLine } from './header-map.js';
import {
  openReason,
  type ItemReason,
  type LowConfidenceWord,
} from './reasons.js';

/**
 * HU-025 presentation of a description. Fields the text does not state stay
 * empty; an ambiguous reading leaves them empty too (the flag is reported
 * separately).
 */
export function derivePresentation(description: string): {
  presentation: ItemPresentation;
  ambiguous: boolean;
} {
  if (description.trim() === '') {
    return { presentation: { ...EMPTY_PRESENTATION }, ambiguous: false };
  }
  const parsed = parsePresentation(description);
  return {
    presentation: {
      packType: parsed.packType,
      unitsPerPack: parsed.unitsPerPack,
      unitType: parsed.unitType,
      contentPerUnit: parsed.contentPerUnit,
      contentUnit: parsed.contentUnit,
    },
    ambiguous: parsed.needsReview.includes('AMBIGUOUS_PRESENTATION'),
  };
}

/** The unit as stored: the canonical HU-025 word, or null when unknown. */
export function normalizeUnit(text: string | null | undefined): {
  unit: string | null;
  unknown: boolean;
} {
  const trimmed = (text ?? '').trim();
  if (trimmed === '') return { unit: null, unknown: false };
  const recognized = recognizeUnit(trimmed);
  return recognized
    ? { unit: recognized.canonical, unknown: false }
    : { unit: null, unknown: true };
}

const NON_ITEM_START =
  /^(?:sub ?total|total(?: general| neto| final)?|gran total|iva|i v a|neto|descuento|monto(?: total)?|valor total|nota|notas|obs|observacion|observaciones|importante|gracias|saludos|atte|atentamente|firma|fecha|forma de pago|condiciones(?: de pago)?|plazo de entrega)\b/;

/**
 * Rows that are probably not products: totals, subtotals, notes and repeated
 * headers (HU-019). They are kept, flagged, and the owner decides.
 */
export function looksLikeNonItem(text: string): boolean {
  const folded = foldKey(text);
  if (folded === '') return false;
  if (NON_ITEM_START.test(folded)) return true;
  return looksLikeHeaderLine(text);
}

export interface ItemInput {
  description: string;
  quantity: string | null;
  /** Reason for an empty quantity, when it was not just left blank. */
  quantityIssue: 'MISSING' | 'AMBIGUOUS' | null;
  ambiguousText?: string | null;
  /** The unit text as written; it is normalized here. */
  unitText: string | null;
  brand: string | null;
  code: string | null;
  evidence: ItemEvidence;
  /** Reasons the extractor already knows (OCR confidence, row structure). */
  extraReasons?: ItemReason[];
  /** Text used to decide whether the row is a total/note/header. */
  nonItemText?: string;
  /** True for rows above the header of a spreadsheet. */
  forceNonItem?: boolean;
  /** A row with no identifiable columns: its own reason replaces "missing quantity". */
  skipQuantityReason?: boolean;
  lowConfidenceWords?: LowConfidenceWord[];
}

const cleanText = (value: string | null | undefined): string | null => {
  const text = (value ?? '').replace(/\s+/g, ' ').trim();
  return text === '' ? null : text;
};

/** Builds one extracted item and the review reasons it deserves. */
export function buildExtractedItem(input: ItemInput): ExtractedItem {
  const description = (input.description ?? '').replace(/\s+/g, ' ').trim();
  const reasons: ItemReason[] = [...(input.extraReasons ?? [])];

  const { presentation, ambiguous } = derivePresentation(description);
  const { unit, unknown } = normalizeUnit(input.unitText);

  const nonItem =
    input.forceNonItem === true ||
    looksLikeNonItem(input.nonItemText ?? description);

  if (description === '') reasons.push(openReason('MISSING_DESCRIPTION'));
  if (input.quantity === null && input.skipQuantityReason !== true) {
    if (input.quantityIssue === 'AMBIGUOUS') {
      reasons.push(
        openReason('AMBIGUOUS_QUANTITY', {
          originalText: input.ambiguousText ?? input.evidence.rawText,
        }),
      );
    } else {
      reasons.push(openReason('MISSING_QUANTITY'));
    }
  }
  if (unknown) {
    reasons.push(
      openReason('UNKNOWN_UNIT', { originalText: input.unitText ?? '' }),
    );
  }
  if (ambiguous) reasons.push(openReason('AMBIGUOUS_PRESENTATION'));
  if (input.lowConfidenceWords && input.lowConfidenceWords.length > 0) {
    reasons.push(
      openReason('LOW_OCR_CONFIDENCE', { words: input.lowConfidenceWords }),
    );
  }
  if (nonItem) reasons.push(openReason('NOT_AN_ITEM'));

  return {
    description,
    quantity: input.quantity,
    unit,
    brand: cleanText(input.brand),
    code: cleanText(input.code),
    presentation,
    reasons,
    evidence: input.evidence,
  };
}

const duplicateKey = (item: ExtractedItem): string | null => {
  const tokens = [...new Set(foldKey(item.description).split(' '))]
    .filter(Boolean)
    .sort();
  return tokens.length === 0 ? null : tokens.join(' ');
};

/**
 * Marks items that look like the same product (HU-019). Both are kept; nothing
 * is merged. Two items match when they have the same words in any order, or
 * the same code. Rows already flagged as "not an item" are left out.
 */
export function flagPossibleDuplicates(items: ExtractedItem[]): void {
  const groups = new Map<string, number[]>();
  const add = (key: string, index: number) => {
    const group = groups.get(key);
    if (group) group.push(index);
    else groups.set(key, [index]);
  };
  items.forEach((item, index) => {
    if (item.reasons.some((reason) => reason.code === 'NOT_AN_ITEM')) return;
    const words = duplicateKey(item);
    if (words !== null) add(`d:${words}`, index);
    const code = item.code === null ? '' : foldKey(item.code);
    if (code !== '') add(`c:${code}`, index);
  });
  const peers = new Map<number, Set<number>>();
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    for (const member of members) {
      const set = peers.get(member) ?? new Set<number>();
      for (const other of members) if (other !== member) set.add(other);
      peers.set(member, set);
    }
  }
  for (const [index, set] of peers) {
    const item = items[index];
    if (!item) continue;
    item.reasons.push(
      openReason('POSSIBLE_DUPLICATE', {
        duplicateOfPositions: [...set].sort((a, b) => a - b).map((i) => i + 1),
      }),
    );
  }
}
