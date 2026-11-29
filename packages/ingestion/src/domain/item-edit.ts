import { derivePresentation, normalizeUnit } from './item-builder.js';
import type { ExtractedSnapshot, ItemContent } from './item.js';
import {
  MAX_BRAND_LENGTH,
  MAX_CODE_LENGTH,
  MAX_DESCRIPTION_LENGTH,
  MAX_UNIT_LENGTH,
} from './limits.js';
import { parseQuantityNumber } from './quantity.js';
import type { ItemReason, ReviewReasonCode } from './reasons.js';

/** What the owner may change on an item (HU-020). Absent = untouched. */
export interface ItemPatch {
  description?: string;
  /** A number or a string such as "0,5". */
  quantity?: number | string;
  /** null or "" clears it. */
  unit?: string | null;
  brand?: string | null;
  code?: string | null;
}

export type ItemFieldErrors = Partial<Record<keyof ItemPatch, string>>;

export class ItemValidationError extends Error {
  constructor(readonly fields: ItemFieldErrors) {
    super('invalid item');
    this.name = 'ItemValidationError';
  }
}

export const QUANTITY_ERROR =
  'La cantidad debe ser un número mayor que 0 y hasta 100.000 (se aceptan decimales, por ejemplo 0,5)';

/** Quantity typed by the owner: positive, <= 100.000, decimals allowed. */
export function validateQuantityInput(value: unknown): string | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return parseQuantityNumber(String(value));
  }
  if (typeof value === 'string') return parseQuantityNumber(value);
  return null;
}

const trimmed = (value: string) => value.replace(/\s+/g, ' ').trim();

export interface EditResult {
  content: ItemContent;
  reasons: ItemReason[];
  changed: boolean;
}

function closeReasons(
  reasons: ItemReason[],
  shouldClose: (code: ReviewReasonCode) => boolean,
): ItemReason[] {
  return reasons.map((reason) =>
    reason.status === 'OPEN' && shouldClose(reason.code)
      ? { ...reason, status: 'RESOLVED', resolution: 'EDITED' }
      : reason,
  );
}

/**
 * Applies a patch to an item. Every field is validated first; if any is
 * invalid nothing changes and every error is reported (the previous value is
 * kept, HU-020). Reasons whose cause the correction removed are closed:
 *  - quantity set        -> missing / ambiguous quantity
 *  - description edited  -> missing description, unrecognized row, doubtful
 *                           OCR reading, and ambiguous presentation if the
 *                           new text is no longer ambiguous
 *  - unit edited         -> unknown unit, when it is now known or cleared
 * "Not an item" and "possible duplicate" only close by being confirmed as
 * correct or by deleting the item.
 */
export function applyEdit(
  current: ItemContent,
  reasons: ItemReason[],
  patch: ItemPatch,
): EditResult {
  const errors: ItemFieldErrors = {};
  const next: ItemContent = { ...current };
  let descriptionEdited = false;
  let quantityEdited = false;
  let unitEdited = false;

  if (patch.description !== undefined) {
    const description = trimmed(patch.description);
    if (description === '') {
      errors.description = 'La descripción no puede estar vacía';
    } else if (description.length > MAX_DESCRIPTION_LENGTH) {
      errors.description = `La descripción no puede superar los ${MAX_DESCRIPTION_LENGTH} caracteres`;
    } else if (description !== current.description) {
      next.description = description;
      descriptionEdited = true;
    }
  }
  if (patch.quantity !== undefined) {
    const quantity = validateQuantityInput(patch.quantity);
    if (quantity === null) errors.quantity = QUANTITY_ERROR;
    else {
      next.quantity = quantity;
      quantityEdited = true;
    }
  }
  if (patch.unit !== undefined) {
    const text = patch.unit === null ? '' : trimmed(patch.unit);
    if (text.length > MAX_UNIT_LENGTH) {
      errors.unit = `La unidad no puede superar los ${MAX_UNIT_LENGTH} caracteres`;
    } else {
      const normalized = normalizeUnit(text);
      // An unrecognized unit typed by the owner is kept as typed; the reason
      // stays open until they confirm it or use a known one.
      next.unit = text === '' ? null : (normalized.unit ?? text);
      unitEdited = true;
    }
  }
  if (patch.brand !== undefined) {
    const text = patch.brand === null ? '' : trimmed(patch.brand);
    if (text.length > MAX_BRAND_LENGTH) {
      errors.brand = `La marca no puede superar los ${MAX_BRAND_LENGTH} caracteres`;
    } else next.brand = text === '' ? null : text;
  }
  if (patch.code !== undefined) {
    const text = patch.code === null ? '' : trimmed(patch.code);
    if (text.length > MAX_CODE_LENGTH) {
      errors.code = `El código no puede superar los ${MAX_CODE_LENGTH} caracteres`;
    } else next.code = text === '' ? null : text;
  }
  if (Object.keys(errors).length > 0) throw new ItemValidationError(errors);

  let presentationAmbiguous = false;
  if (descriptionEdited) {
    const derived = derivePresentation(next.description);
    next.presentation = derived.presentation;
    presentationAmbiguous = derived.ambiguous;
  }
  const unitKnownNow =
    unitEdited && (next.unit === null || !normalizeUnit(next.unit).unknown);

  const nextReasons = closeReasons(reasons, (code) => {
    switch (code) {
      case 'MISSING_QUANTITY':
      case 'AMBIGUOUS_QUANTITY':
        return quantityEdited;
      case 'MISSING_DESCRIPTION':
      case 'UNRECOGNIZED_ROW':
      case 'LOW_OCR_CONFIDENCE':
        return descriptionEdited;
      case 'AMBIGUOUS_PRESENTATION':
        return descriptionEdited && !presentationAmbiguous;
      case 'UNKNOWN_UNIT':
        return unitKnownNow;
      default:
        return false;
    }
  });

  const changed =
    JSON.stringify(next) !== JSON.stringify(current) ||
    JSON.stringify(nextReasons) !== JSON.stringify(reasons);
  return { content: next, reasons: nextReasons, changed };
}

/** "It is correct as it is": closes one reason without touching the item. */
export function confirmReasonAsCorrect(
  reasons: ItemReason[],
  code: ReviewReasonCode,
): ItemReason[] | null {
  if (!reasons.some((r) => r.code === code && r.status === 'OPEN')) {
    return null;
  }
  return reasons.map((reason) =>
    reason.code === code && reason.status === 'OPEN'
      ? { ...reason, status: 'RESOLVED', resolution: 'CONFIRMED_OK' }
      : reason,
  );
}

/**
 * Back to what the extraction produced. The snapshot was taken when every
 * reason was still open, so restoring it brings all of them back.
 */
export function restoreOriginal(snapshot: ExtractedSnapshot): {
  content: ItemContent;
  reasons: ItemReason[];
} {
  const { reasons, ...content } = snapshot;
  return {
    content: structuredClone(content),
    reasons: structuredClone(reasons),
  };
}
