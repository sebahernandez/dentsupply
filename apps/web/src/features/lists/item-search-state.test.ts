import { describe, expect, it } from 'vitest';
import { itemSearch, versionItem } from './fixtures';
import { describeItemSearch } from './item-search-state';

describe('describeItemSearch', () => {
  it('never searched: pending, never "no results"', () => {
    const state = describeItemSearch(
      versionItem({ searchStatus: 'PENDING', search: null, searchedAt: null }),
    );
    expect(state.kind).toBe('PENDING');
  });

  it('refresh in progress keeps the previous results and their date', () => {
    const search = itemSearch();
    const state = describeItemSearch(
      versionItem({
        searchStatus: 'PENDING',
        search,
        searchedAt: search.searchedAt,
      }),
    );
    expect(state).toEqual({
      kind: 'UPDATING',
      previous: search,
      previousDate: search.searchedAt,
    });
  });

  it('refresh in progress over a previous NO_RESULTS is not "no results"', () => {
    const search = itemSearch({ outcome: 'NO_RESULTS', total: 0 });
    const state = describeItemSearch(
      versionItem({ searchStatus: 'PENDING', search }),
    );
    expect(state.kind).toBe('UPDATING');
    expect(state).toMatchObject({ previous: null });
  });

  it('a failed item is never "no results", even over an old NO_RESULTS', () => {
    const search = itemSearch({ outcome: 'NO_RESULTS', total: 0 });
    expect(
      describeItemSearch(versionItem({ searchStatus: 'FAILED', search })).kind,
    ).toBe('FAILED');
    expect(
      describeItemSearch(
        versionItem({ searchStatus: 'FAILED', search: null, searchedAt: null }),
      ).kind,
    ).toBe('FAILED');
  });

  it('a failed refresh keeps the last good results', () => {
    const search = itemSearch();
    const state = describeItemSearch(
      versionItem({ searchStatus: 'FAILED', search }),
    );
    expect(state).toMatchObject({ kind: 'FAILED', previous: search });
  });

  it('only DONE with NO_RESULTS is "no results"', () => {
    const search = itemSearch({ outcome: 'NO_RESULTS', total: 0 });
    expect(
      describeItemSearch(versionItem({ searchStatus: 'DONE', search })).kind,
    ).toBe('NO_RESULTS');
    expect(describeItemSearch(versionItem()).kind).toBe('RESULTS');
  });

  it('DONE without a stored result is unknown, not "no results"', () => {
    expect(
      describeItemSearch(versionItem({ search: null, searchedAt: null })).kind,
    ).toBe('UNKNOWN');
  });

  it('a search that could not run is neither found nor empty', () => {
    const search = itemSearch({
      outcome: 'NOT_SEARCHABLE',
      total: 0,
      query: null,
    });
    expect(describeItemSearch(versionItem({ search })).kind).toBe(
      'NOT_SEARCHABLE',
    );
  });
});
