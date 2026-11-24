import type { SearchFilters } from '@/lib/api/types';

/** Same limits as the API (HU-001, HU-003). */
export const QUERY_MIN_USEFUL_CHARS = 2;
export const QUERY_MAX_LENGTH = 200;

export const QUERY_HINT =
  'Escribe entre 2 y 200 caracteres, con al menos 2 letras o números.';

const ATTRIBUTE_KEY = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
const ATTRIBUTE_PREFIX = 'attr.';

/** A search as it lives in the URL: bookmarkable, back/forward friendly. */
export interface SearchInput {
  query: string;
  /** Brand slug. */
  brand?: string;
  attributes: Record<string, string>;
  page: number;
}

/** Letters and digits only, accents ignored: punctuation never counts. */
export function usefulCharCount(text: string): number {
  return (
    text
      .normalize('NFKD')
      .replace(/\p{M}+/gu, '')
      .match(/[\p{L}\p{N}]/gu)?.length ?? 0
  );
}

/** The validation hint for a query, or null when it can be searched. */
export function validateQuery(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.length > QUERY_MAX_LENGTH) {
    return `La consulta no puede superar los ${QUERY_MAX_LENGTH} caracteres.`;
  }
  if (usefulCharCount(trimmed) < QUERY_MIN_USEFUL_CHARS) {
    return 'La consulta debe tener al menos 2 caracteres útiles (letras o números).';
  }
  return null;
}

interface ParamsReader {
  get(name: string): string | null;
  entries(): IterableIterator<[string, string]>;
}

export function parseSearchParams(params: ParamsReader): SearchInput {
  const attributes: Record<string, string> = {};
  for (const [name, value] of params.entries()) {
    if (!name.startsWith(ATTRIBUTE_PREFIX) || value.trim() === '') continue;
    const key = name.slice(ATTRIBUTE_PREFIX.length);
    if (ATTRIBUTE_KEY.test(key)) attributes[key] = value.trim();
  }
  const page = Number(params.get('page'));
  const brand = params.get('brand')?.trim();
  return {
    query: (params.get('q') ?? '').trim(),
    brand: brand ? brand : undefined,
    attributes,
    page: Number.isInteger(page) && page >= 1 && page <= 1000 ? page : 1,
  };
}

/** `/search?q=...&brand=...&attr.shade=...&page=2` (default values omitted). */
export function buildSearchHref(
  input: SearchInput,
  path: string = '/search',
): string {
  const params = new URLSearchParams();
  if (input.query) params.set('q', input.query);
  if (input.brand) params.set('brand', input.brand);
  for (const key of Object.keys(input.attributes).sort()) {
    params.set(`${ATTRIBUTE_PREFIX}${key}`, input.attributes[key] as string);
  }
  if (input.page > 1) params.set('page', String(input.page));
  const suffix = params.toString();
  return suffix ? `${path}?${suffix}` : path;
}

/** Stable identity of "the same search page". */
export function searchKey(input: SearchInput): string {
  return buildSearchHref(input, '');
}

export function toApiFilters(input: SearchInput): SearchFilters | undefined {
  const hasAttributes = Object.keys(input.attributes).length > 0;
  if (!input.brand && !hasAttributes) return undefined;
  return {
    ...(input.brand ? { brand: input.brand } : {}),
    ...(hasAttributes ? { attributes: input.attributes } : {}),
  };
}

/** A saved search (history, pending query) as a first-page search input. */
export function inputFromSaved(
  queryText: string,
  filters: SearchFilters,
): SearchInput {
  return {
    query: queryText,
    brand: filters.brand,
    attributes: filters.attributes ?? {},
    page: 1,
  };
}

export function hasFilters(input: SearchInput): boolean {
  return Boolean(input.brand) || Object.keys(input.attributes).length > 0;
}
