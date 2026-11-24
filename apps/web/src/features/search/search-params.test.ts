import { describe, expect, it } from 'vitest';
import {
  buildSearchHref,
  parseSearchParams,
  searchKey,
  toApiFilters,
  usefulCharCount,
  validateQuery,
} from './search-params';

describe('validateQuery', () => {
  it('accepts 2 to 200 characters with at least 2 useful ones', () => {
    expect(validateQuery('ab')).toBeNull();
    expect(validateQuery('  Resina A2  ')).toBeNull();
    expect(validateQuery('x'.repeat(200))).toBeNull();
  });

  it('rejects short, punctuation-only and overlong text', () => {
    expect(validateQuery('a')).toMatch(/al menos 2 caracteres útiles/);
    expect(validateQuery('  a  ')).not.toBeNull();
    expect(validateQuery('!! ..')).not.toBeNull();
    expect(validateQuery('x'.repeat(201))).toMatch(/200 caracteres/);
  });

  it('counts accented letters as useful', () => {
    expect(usefulCharCount('ó!')).toBe(1);
    expect(usefulCharCount('Ñu')).toBe(2);
  });
});

describe('search URL', () => {
  const read = (search: string) =>
    parseSearchParams(new URLSearchParams(search));

  it('reads query, brand, attribute filters and page', () => {
    expect(
      read(
        'q=resina&brand=marca-a&attr.shade=A2&attr.contentPerUnit=4+G&page=3',
      ),
    ).toEqual({
      query: 'resina',
      brand: 'marca-a',
      attributes: { shade: 'A2', contentPerUnit: '4 G' },
      page: 3,
    });
  });

  it('falls back to page 1 and drops unusable parameters', () => {
    expect(read('q=a&page=0').page).toBe(1);
    expect(read('q=a&page=abc').page).toBe(1);
    expect(read('q=a&attr.bad-key=x&attr.shade=').attributes).toEqual({});
    expect(read('').query).toBe('');
  });

  it('builds a stable href that parses back to the same search', () => {
    const input = {
      query: 'ionóseal cemento',
      brand: 'marca-a',
      attributes: { shade: 'B2', contentPerUnit: '15 G' },
      page: 2,
    };
    const href = buildSearchHref(input);
    expect(href.startsWith('/search?')).toBe(true);
    expect(read(href.split('?')[1] as string)).toEqual(input);
    expect(searchKey(input)).toBe(href.slice('/search'.length));
  });

  it('omits defaults', () => {
    expect(buildSearchHref({ query: 'ab', attributes: {}, page: 1 })).toBe(
      '/search?q=ab',
    );
  });

  it('turns the URL filters into API filters', () => {
    expect(
      toApiFilters({ query: 'ab', attributes: {}, page: 1 }),
    ).toBeUndefined();
    expect(
      toApiFilters({
        query: 'ab',
        brand: 'marca-a',
        attributes: { shade: 'A2' },
        page: 1,
      }),
    ).toEqual({ brand: 'marca-a', attributes: { shade: 'A2' } });
  });
});
