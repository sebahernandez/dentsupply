import type { ItemSearch, VersionItemView } from '@/lib/api/types';

/**
 * What a version item shows about its search. The rule (docs/DECISIONS.md,
 * 28-11-2026): "no results" exists only for a search that ran and found
 * nothing (DONE with NO_RESULTS). An item that is pending or failed is never
 * drawn as "no results", and while a refresh runs the item keeps its previous
 * results with the date of that search.
 */
export type ItemSearchState =
  /** Never searched yet. */
  | { kind: 'PENDING' }
  /** A new search is running; `previous` still has the last results. */
  | {
      kind: 'UPDATING';
      previous: ItemSearch | null;
      previousDate: string | null;
    }
  /** The last attempt failed; `previous` is the last good result, if any. */
  | { kind: 'FAILED'; previous: ItemSearch | null; previousDate: string | null }
  | { kind: 'RESULTS'; search: ItemSearch; date: string }
  | { kind: 'NO_RESULTS'; search: ItemSearch; date: string }
  /** The search ran but the text cannot be searched (neither found nor empty). */
  | { kind: 'NOT_SEARCHABLE'; search: ItemSearch; date: string }
  /** DONE without a stored result: unknown, never "no results". */
  | { kind: 'UNKNOWN' };

export function describeItemSearch(item: VersionItemView): ItemSearchState {
  const search = item.search;
  const date = item.searchedAt ?? search?.searchedAt ?? null;
  const previous = search?.outcome === 'RESULTS' ? search : null;
  switch (item.searchStatus) {
    case 'PENDING':
      return search
        ? { kind: 'UPDATING', previous, previousDate: date }
        : { kind: 'PENDING' };
    case 'FAILED':
      return { kind: 'FAILED', previous, previousDate: date };
    case 'DONE': {
      if (!search || !date) return { kind: 'UNKNOWN' };
      if (search.outcome === 'RESULTS')
        return { kind: 'RESULTS', search, date };
      if (search.outcome === 'NO_RESULTS') {
        return { kind: 'NO_RESULTS', search, date };
      }
      return { kind: 'NOT_SEARCHABLE', search, date };
    }
  }
}
