import { createHmac } from 'node:crypto';
import { foldKey } from '@dentsupply/catalog';

/** HU-003: queries have 2 to 200 characters; at least 2 must be useful. */
export const QUERY_MIN_USEFUL_CHARS = 2;
export const QUERY_MAX_LENGTH = 200;
export const PAGE_SIZE = 20;

/** Filters of a search (HU-003). Every filter applies (AND semantics). */
export interface SearchFilters {
  /** Brand slug. */
  brand?: string;
  /** Clinical attribute key -> value ("A2", "2%", "1.8 ML"). */
  attributes?: Record<string, string>;
}

/**
 * Useful characters are letters and digits after folding case and accents:
 * punctuation and spaces never count ("a ", "!!" and " . " are not queries).
 */
export function usefulCharCount(text: string): number {
  return foldKey(text).replace(/ /g, '').length;
}

export function isValidQueryText(text: string): boolean {
  const trimmed = text.trim();
  return (
    trimmed.length <= QUERY_MAX_LENGTH &&
    usefulCharCount(trimmed) >= QUERY_MIN_USEFUL_CHARS
  );
}

/** Upper-case letters and digits only, accents removed ("ej-flow a2" -> "EJFLOWA2"). */
export function codeKeyOf(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

/**
 * A barcode typed with or without leading zeros: digits only, 8 to 14 of them,
 * zeros stripped, so "07800000000016" equals the stored GTIN-14.
 */
export function gtinKeyOf(text: string): string | null {
  const digits = text.replace(/[\s-]/g, '');
  if (!/^\d{8,14}$/.test(digits)) return null;
  const stripped = digits.replace(/^0+/, '');
  return stripped === '' ? null : stripped;
}

export interface NormalizedQuery {
  /** The trimmed text as typed. Kept for history and pending queries only. */
  text: string;
  /** Case- and accent-insensitive form: what "the same query" means. */
  folded: string;
  codeKey: string;
  gtinKey: string | null;
  filters: NormalizedFilters;
}

export interface NormalizedFilters {
  brand: string | null;
  /** Sorted by key, values folded. */
  attributes: [string, string][];
}

const CONTENT_VALUE = /^\s*(\d+(?:[.,]\d+)?)\s*([a-zA-Z]+)\s*$/;

/**
 * Comparable form of an attribute value, for filters and for stored values:
 * folded, and contents as "<number> <unit>" so "1,8 ml", "1.80 ML" and the
 * stored { amount: "1.8", unit: "ML" } all become "1 8 ml".
 */
export function foldAttributeValue(raw: string): string {
  const content = CONTENT_VALUE.exec(raw);
  if (content) {
    const amount = Number((content[1] as string).replace(',', '.'));
    if (Number.isFinite(amount)) {
      return foldKey(`${amount} ${content[2] as string}`);
    }
  }
  return foldKey(raw);
}

export function normalizeFilters(
  filters: SearchFilters | undefined,
): NormalizedFilters {
  const attributes = Object.entries(filters?.attributes ?? {})
    .map(([key, value]): [string, string] => [key, foldAttributeValue(value)])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return {
    brand: filters?.brand ? filters.brand.trim().toLowerCase() : null,
    attributes,
  };
}

export function normalizeQuery(
  text: string,
  filters?: SearchFilters,
): NormalizedQuery {
  const trimmed = text.trim();
  return {
    text: trimmed,
    folded: foldKey(trimmed),
    codeKey: codeKeyOf(trimmed),
    gtinKey: gtinKeyOf(trimmed),
    filters: normalizeFilters(filters),
  };
}

/**
 * Stable identity of "the same search" for one visitor (HU-001): a keyed hash
 * of the normalized query and filters, never of the page. The text itself is
 * not stored for this purpose.
 */
export function queryFingerprint(
  secret: string,
  query: Pick<NormalizedQuery, 'folded' | 'filters'>,
): string {
  const payload = JSON.stringify([
    query.folded,
    query.filters.brand,
    query.filters.attributes,
  ]);
  return createHmac('sha256', secret)
    .update('query:')
    .update(payload)
    .digest('hex');
}
