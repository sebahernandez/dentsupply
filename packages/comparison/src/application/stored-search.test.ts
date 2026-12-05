import { describe, expect, it } from 'vitest';
import { readStoredSearch, resolveRequestedUnit } from './stored-search.js';

const offer = (extra: Record<string, unknown> = {}) => ({
  publicationId: 'p1',
  supplierId: 's1',
  supplierName: 'Alfa',
  sourceName: 'Tienda',
  title: 'Resina',
  level: 'EXACT',
  price: '9500',
  currency: 'CLP',
  taxStatus: 'INCLUDED',
  pack: { packType: 'caja', unitsPerPack: 25, unitType: 'unidad' },
  stock: { state: 'CONFIRMED', availability: 'AVAILABLE' },
  verifiedAt: '2026-11-29T00:00:00Z',
  stale: false,
  ...extra,
});

const done = (view: unknown, outcome = 'RESULTS') => ({
  searchStatus: 'DONE',
  search: { outcome, view },
});

describe('lectura de la búsqueda guardada (HU-043)', () => {
  it('lee ofertas de resultados y alternativas sin duplicar publicaciones', () => {
    const stored = readStoredSearch(
      done({
        results: [
          {
            kind: 'VARIANT',
            id: 'v1',
            name: 'Resina A2',
            offers: [
              offer(),
              offer({ publicationId: 'p2', level: 'POSSIBLE' }),
            ],
          },
          {
            kind: 'UNCLASSIFIED',
            offers: [offer({ publicationId: 'p3', level: null })],
          },
        ],
        alternatives: {
          items: [
            {
              offers: [
                offer({ level: 'ALTERNATIVE' }),
                offer({ publicationId: 'p4', level: 'ALTERNATIVE' }),
              ],
            },
          ],
        },
      }),
    );
    expect(stored.state).toBe('SEARCHED');
    expect(stored.offers.map((o) => [o.publicationId, o.level])).toEqual([
      ['p1', 'EXACT'],
      ['p2', 'POSSIBLE'],
      ['p3', null],
      ['p4', 'ALTERNATIVE'],
    ]);
    expect(stored.variants).toEqual([{ variantId: 'v1', name: 'Resina A2' }]);
    // Only offers of a variant group carry its id (HU-044).
    expect(stored.offers.map((o) => o.variantId)).toEqual([
      'v1',
      'v1',
      null,
      null,
    ]);
  });

  it('cuenta solo las variantes que traen ofertas y las identifica por id', () => {
    const stored = readStoredSearch(
      done({
        results: [
          { kind: 'VARIANT', id: 'a2', name: 'A2', offers: [offer()] },
          { kind: 'VARIANT', id: 'a3', name: 'A3', offers: [] },
          {
            kind: 'VARIANT',
            id: 'a4',
            name: 'A4',
            offers: [offer({ publicationId: 'p9' })],
          },
        ],
        alternatives: { items: [] },
      }),
    );
    expect(stored.variants.map((v) => v.variantId)).toEqual(['a2', 'a4']);
  });

  it('NO_RESULTS es una búsqueda real sin ofertas; todo lo demás es «sin búsqueda»', () => {
    expect(readStoredSearch(done(null, 'NO_RESULTS'))).toMatchObject({
      state: 'SEARCHED',
      offers: [],
    });
    for (const item of [
      { searchStatus: 'PENDING', search: null },
      {
        searchStatus: 'FAILED',
        search: {
          outcome: 'RESULTS',
          view: { results: [{ offers: [offer()] }] },
        },
      },
      { searchStatus: 'DONE', search: { outcome: 'NOT_SEARCHABLE' } },
      { searchStatus: 'DONE', search: null },
    ]) {
      expect(readStoredSearch(item)).toMatchObject({
        state: 'NOT_SEARCHED',
        offers: [],
      });
    }
  });

  it('cuenta las ofertas guardadas sin supplierId y no las agrupa por nombre', () => {
    const legacy = offer();
    delete (legacy as Record<string, unknown>).supplierId;
    const stored = readStoredSearch(
      done({
        results: [
          { kind: 'VARIANT', offers: [legacy, offer({ publicationId: 'p2' })] },
        ],
      }),
    );
    expect(stored.offersWithoutSupplierId).toBe(1);
    expect(stored.offers).toHaveLength(1);
  });

  it('un dato desconocido nunca se asume: IVA y stock caen en UNKNOWN', () => {
    const stored = readStoredSearch(
      done({
        results: [
          {
            kind: 'VARIANT',
            offers: [offer({ taxStatus: 'raro', stock: { state: 'raro' } })],
          },
        ],
      }),
    );
    expect(stored.offers[0]).toMatchObject({
      taxStatus: 'UNKNOWN',
      stock: { state: 'UNKNOWN', availability: null },
    });
  });
});

describe('unidad pedida (HU-025)', () => {
  it.each([
    ['cajas', 'caja'],
    ['UN', 'unidad'],
    ['u', 'unidad'],
  ])('reconoce %s', (text, canonical) => {
    expect(resolveRequestedUnit(text)).toMatchObject({
      canonical,
      kind: 'PACKAGING',
    });
  });
  it.each([null, '', 'varios'])('no adivina %s', (text) => {
    expect(resolveRequestedUnit(text)).toBeNull();
  });
});
