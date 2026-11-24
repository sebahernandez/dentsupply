/**
 * Strong identifiers (HU-027). Both normalizers return null when the value
 * cannot be trusted: an unreadable code is "not declared", never guessed.
 */

const GTIN_LENGTHS = new Set([8, 12, 13, 14]);

/**
 * Normalizes a GTIN/EAN/UPC to its 14-digit form after validating the length
 * and the GS1 check digit. Spaces and hyphens are ignored.
 */
export function normalizeGtin(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const digits = raw.replace(/[\s-]/g, '');
  if (!/^\d+$/.test(digits) || !GTIN_LENGTHS.has(digits.length)) return null;
  const padded = digits.padStart(14, '0');
  let sum = 0;
  for (let i = 0; i < 13; i += 1) {
    sum += Number(padded[i]) * (i % 2 === 0 ? 3 : 1);
  }
  const check = (10 - (sum % 10)) % 10;
  return check === Number(padded[13]) ? padded : null;
}

/** True when the GTIN is well formed (length and check digit). */
export const isValidGtin = (raw: string): boolean =>
  normalizeGtin(raw) !== null;

const MIN_CODE_LENGTH = 3;

/**
 * Manufacturer codes compare ignoring case, spaces and punctuation
 * ("REF-123 A" equals "ref123a"). Too short codes are not identifiers.
 */
export function normalizeManufacturerCode(
  raw: string | null | undefined,
): string | null {
  if (typeof raw !== 'string') return null;
  const folded = raw
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  return folded.length >= MIN_CODE_LENGTH ? folded : null;
}
