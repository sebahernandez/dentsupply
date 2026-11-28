import { describe, expect, it } from 'vitest';
import {
  dataOriginOf,
  pickOneOfferPerSupplier,
  type OfferFacts,
} from './offer-selection.js';

const facts = (over: Partial<OfferFacts>): OfferFacts => ({
  supplierId: 's1',
  sourceId: 'src-a',
  packKey: 'box~10',
  verifiedAt: new Date('2026-11-01T10:00:00Z'),
  stockConfirmed: false,
  exact: true,
  publicationId: 'b',
  ...over,
});
const pick = (items: OfferFacts[]) =>
  pickOneOfferPerSupplier(items, (i) => i).map((i) => i.publicationId);

describe('dataOriginOf', () => {
  it('only PUBLIC sources are public-site data', () => {
    expect(dataOriginOf('PUBLIC')).toBe('PUBLIC_SITE');
    for (const kind of ['SHOPIFY', 'WOOCOMMERCE', 'FILE_IMPORT'] as const) {
      expect(dataOriginOf(kind)).toBe('SUPPLIER_STORE');
    }
  });
});

describe('pickOneOfferPerSupplier', () => {
  it('keeps the most recently verified copy', () => {
    expect(
      pick([
        facts({ publicationId: 'a' }),
        facts({
          publicationId: 'b',
          sourceId: 'src-b',
          verifiedAt: new Date('2026-11-02T10:00:00Z'),
        }),
      ]),
    ).toEqual(['b']);
  });
  it('breaks a tie by confirmed stock, then EXACT, then the lowest id', () => {
    expect(
      pick([
        facts({ publicationId: 'a' }),
        facts({ publicationId: 'b', sourceId: 'src-b', stockConfirmed: true }),
      ]),
    ).toEqual(['b']);
    expect(
      pick([
        facts({ publicationId: 'a', exact: false }),
        facts({ publicationId: 'b', sourceId: 'src-b' }),
      ]),
    ).toEqual(['b']);
    expect(
      pick([
        facts({ publicationId: 'z' }),
        facts({ publicationId: 'c', sourceId: 'src-b' }),
      ]),
    ).toEqual(['c']);
  });
  it('keeps one source per supplier and per pack, in input order', () => {
    expect(
      pick([
        facts({ publicationId: 'a', supplierId: 's1' }),
        facts({ publicationId: 'b', supplierId: 's2', sourceId: 'src-b' }),
        facts({
          publicationId: 'c',
          supplierId: 's1',
          packKey: 'box~50',
          sourceId: 'src-b',
        }),
        facts({
          publicationId: 'd',
          supplierId: 's1',
          sourceId: 'src-b',
          verifiedAt: null,
        }),
      ]),
    ).toEqual(['a', 'b', 'c']);
  });
  it('keeps every publication of one source: they are distinct listings', () => {
    expect(
      pick([
        facts({ publicationId: 'a' }),
        facts({ publicationId: 'b' }),
        facts({
          publicationId: 'c',
          sourceId: 'src-b',
          verifiedAt: new Date('2026-10-01T00:00:00Z'),
        }),
      ]),
    ).toEqual(['a', 'b']);
  });
});
