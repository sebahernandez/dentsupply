/**
 * Review reasons of an item (HU-019) and their plain-language messages.
 * A reason is data about the item, never a decision: nothing here removes or
 * merges items, and nothing fills a missing value.
 */
export const REVIEW_REASON_CODES = [
  'MISSING_QUANTITY',
  'AMBIGUOUS_QUANTITY',
  'UNKNOWN_UNIT',
  'AMBIGUOUS_PRESENTATION',
  'LOW_OCR_CONFIDENCE',
  'NOT_AN_ITEM',
  'POSSIBLE_DUPLICATE',
  'UNRECOGNIZED_ROW',
  'MISSING_DESCRIPTION',
] as const;

export type ReviewReasonCode = (typeof REVIEW_REASON_CODES)[number];

export const REVIEW_REASON_MESSAGES: Record<ReviewReasonCode, string> = {
  MISSING_QUANTITY: 'Falta la cantidad',
  AMBIGUOUS_QUANTITY: 'Cantidad ambigua',
  UNKNOWN_UNIT: 'No reconocemos la unidad',
  AMBIGUOUS_PRESENTATION: 'La presentación es ambigua',
  LOW_OCR_CONFIDENCE: 'Lectura dudosa',
  NOT_AN_ITEM: 'Probablemente no es un ítem',
  POSSIBLE_DUPLICATE: 'Posible duplicado',
  UNRECOGNIZED_ROW: 'No pudimos identificar los campos de esta fila',
  MISSING_DESCRIPTION: 'Falta la descripción',
};

export interface LowConfidenceWord {
  text: string;
  /** 0..100 as reported by the OCR engine. */
  confidence: number;
}

export interface ReasonDetail {
  /** AMBIGUOUS_QUANTITY / UNKNOWN_UNIT: the text exactly as it was written. */
  originalText?: string;
  /** LOW_OCR_CONFIDENCE: the words that were read with low confidence. */
  words?: LowConfidenceWord[];
  /** POSSIBLE_DUPLICATE: positions (1-based) of the items that look the same. */
  duplicateOfPositions?: number[];
}

export type ReasonResolution = 'EDITED' | 'CONFIRMED_OK';

export interface ItemReason {
  code: ReviewReasonCode;
  status: 'OPEN' | 'RESOLVED';
  resolution?: ReasonResolution;
  detail?: ReasonDetail;
}

export function openReason(
  code: ReviewReasonCode,
  detail?: ReasonDetail,
): ItemReason {
  return detail === undefined
    ? { code, status: 'OPEN' }
    : { code, status: 'OPEN', detail };
}

export const hasOpenReasons = (reasons: readonly ItemReason[]): boolean =>
  reasons.some((reason) => reason.status === 'OPEN');

export function isReviewReasonCode(value: unknown): value is ReviewReasonCode {
  return (
    typeof value === 'string' &&
    (REVIEW_REASON_CODES as readonly string[]).includes(value)
  );
}

/** Reads reasons stored as JSON, dropping anything malformed. */
export function parseReasons(value: unknown): ItemReason[] {
  if (!Array.isArray(value)) return [];
  const reasons: ItemReason[] = [];
  for (const entry of value as unknown[]) {
    if (typeof entry !== 'object' || entry === null) continue;
    const record = entry as Record<string, unknown>;
    if (!isReviewReasonCode(record.code)) continue;
    if (record.status !== 'OPEN' && record.status !== 'RESOLVED') continue;
    const reason: ItemReason = { code: record.code, status: record.status };
    if (
      record.resolution === 'EDITED' ||
      record.resolution === 'CONFIRMED_OK'
    ) {
      reason.resolution = record.resolution;
    }
    if (typeof record.detail === 'object' && record.detail !== null) {
      reason.detail = record.detail as ReasonDetail;
    }
    reasons.push(reason);
  }
  return reasons;
}
