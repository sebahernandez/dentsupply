import { foldKey } from '@dentsupply/catalog';
import type { Candidate } from './candidate.js';
import {
  PAGE_SIZE,
  foldAttributeValue,
  type NormalizedFilters,
} from './query.js';

/**
 * Display form of a stored attribute value: enum values as they are, contents
 * as "<number> <UNIT>" ("1.8 ML"). It is also what the filters accept.
 */
export function attributeDisplayValue(value: unknown): string | null {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    const { amount, unit } = value as { amount?: unknown; unit?: unknown };
    if (typeof amount === 'string' && typeof unit === 'string') {
      const number = Number(amount);
      return `${Number.isFinite(number) ? number : amount} ${unit}`;
    }
  }
  return null;
}

/** Filters narrow the results; every filter that is given must hold (AND). */
export function applyFilters(
  candidates: readonly Candidate[],
  filters: NormalizedFilters,
): Candidate[] {
  return candidates.filter((candidate) => {
    if (filters.brand !== null && candidate.brandSlug !== filters.brand) {
      return false;
    }
    return filters.attributes.every(([key, wanted]) => {
      const shown = attributeDisplayValue(candidate.attributes?.[key]);
      return shown !== null && foldAttributeValue(shown) === wanted;
    });
  });
}

const compare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Order of the results (HU-003): an exact code match first, then relevance.
 * Ties break on the folded name, the kind and finally the id, so the order is
 * a pure function of the data: stable across pages and runs. Nothing about the
 * supplier (kind, payment, status) is, or can become, an input.
 */
export function rankCandidates(candidates: readonly Candidate[]): Candidate[] {
  return [...candidates].sort(
    (a, b) =>
      Number(b.codeMatch) - Number(a.codeMatch) ||
      b.score - a.score ||
      compare(foldKey(a.name), foldKey(b.name)) ||
      compare(a.kind, b.kind) ||
      compare(a.groupId, b.groupId),
  );
}

export interface PageSlice<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

export function paginate<T>(items: readonly T[], page: number): PageSlice<T> {
  const total = items.length;
  return {
    items: items.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
    page,
    pageSize: PAGE_SIZE,
    total,
    totalPages: Math.ceil(total / PAGE_SIZE),
  };
}

export interface Facets {
  brands: { slug: string; name: string; count: number }[];
  attributes: {
    key: string;
    label: string;
    values: { value: string; count: number }[];
  }[];
}

/** Values the user can filter by, counted over the matches (before filters). */
export function buildFacets(
  candidates: readonly Candidate[],
  labels: ReadonlyMap<string, string>,
): Facets {
  const brands = new Map<
    string,
    { slug: string; name: string; count: number }
  >();
  const attributes = new Map<string, Map<string, number>>();
  for (const candidate of candidates) {
    if (candidate.brandSlug) {
      const entry = brands.get(candidate.brandSlug) ?? {
        slug: candidate.brandSlug,
        name: candidate.brandName ?? candidate.brandSlug,
        count: 0,
      };
      entry.count += 1;
      brands.set(candidate.brandSlug, entry);
    }
    for (const [key, raw] of Object.entries(candidate.attributes ?? {})) {
      const shown = attributeDisplayValue(raw);
      if (shown === null) continue;
      const values = attributes.get(key) ?? new Map<string, number>();
      values.set(shown, (values.get(shown) ?? 0) + 1);
      attributes.set(key, values);
    }
  }
  return {
    brands: [...brands.values()].sort((a, b) => compare(a.name, b.name)),
    attributes: [...attributes.entries()]
      .sort(([a], [b]) => compare(a, b))
      .map(([key, values]) => ({
        key,
        label: labels.get(key) ?? key,
        values: [...values.entries()]
          .sort(([a], [b]) => compare(a, b))
          .map(([value, count]) => ({ value, count })),
      })),
  };
}
