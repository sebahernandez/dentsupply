import { describe, expect, it } from 'vitest';
import type { Candidate } from './candidate.js';
import { normalizeFilters } from './query.js';
import {
  applyFilters,
  buildFacets,
  paginate,
  rankCandidates,
} from './ranking.js';

const candidate = (
  over: Partial<Candidate> & { groupId: string },
): Candidate => ({
  kind: 'VARIANT',
  name: 'Producto',
  brandSlug: 'marca-a',
  brandName: 'Marca A',
  attributes: null,
  codeMatch: false,
  score: 1,
  sourceIds: [],
  ...over,
});

describe('rankCandidates', () => {
  it('el código exacto va primero, luego la relevancia', () => {
    const ranked = rankCandidates([
      candidate({ groupId: 'a', score: 1 }),
      candidate({ groupId: 'b', score: 0.5, codeMatch: true }),
      candidate({ groupId: 'c', score: 0.7 }),
    ]);
    expect(ranked.map((c) => c.groupId)).toEqual(['b', 'a', 'c']);
  });

  it('los empates se resuelven por nombre y luego por id (orden total)', () => {
    const input = [
      candidate({ groupId: '3', name: 'Beta' }),
      candidate({ groupId: '2', name: 'Árbol' }),
      candidate({ groupId: '1', name: 'Beta' }),
    ];
    const ranked = rankCandidates(input).map((c) => c.groupId);
    expect(ranked).toEqual(['2', '1', '3']);
    expect(rankCandidates([...input].reverse()).map((c) => c.groupId)).toEqual(
      ranked,
    );
  });
});

describe('paginate', () => {
  const items = Array.from({ length: 45 }, (_, i) => i);
  it('20 por página, sin repetidos ni omitidos', () => {
    const pages = [1, 2, 3].map((page) => paginate(items, page));
    expect(pages.map((p) => p.items.length)).toEqual([20, 20, 5]);
    expect(pages.flatMap((p) => p.items)).toEqual(items);
    expect(pages[0]?.total).toBe(45);
    expect(pages[0]?.totalPages).toBe(3);
    expect(paginate(items, 4).items).toEqual([]);
  });
});

describe('applyFilters', () => {
  const list = [
    candidate({
      groupId: 'a2',
      attributes: { shade: 'A2', contentPerUnit: { amount: '4', unit: 'G' } },
    }),
    candidate({
      groupId: 'a3',
      attributes: { shade: 'A3', contentPerUnit: { amount: '4', unit: 'G' } },
    }),
    candidate({
      groupId: 'b2',
      brandSlug: 'marca-b',
      attributes: { shade: 'A2', contentPerUnit: { amount: '20', unit: 'G' } },
    }),
    candidate({ groupId: 'loose', kind: 'UNCLASSIFIED' }),
  ];

  it('aplica todos los filtros a la vez (AND)', () => {
    const ids = (filters: Parameters<typeof normalizeFilters>[0]) =>
      applyFilters(list, normalizeFilters(filters)).map((c) => c.groupId);
    expect(ids({ brand: 'marca-a' })).toEqual(['a2', 'a3', 'loose']);
    expect(ids({ attributes: { shade: 'a2' } })).toEqual(['a2', 'b2']);
    expect(
      ids({ attributes: { shade: 'A2', contentPerUnit: '4,0 g' } }),
    ).toEqual(['a2']);
    expect(
      ids({
        brand: 'marca-b',
        attributes: { shade: 'A2', contentPerUnit: '4 g' },
      }),
    ).toEqual([]);
  });

  it('un atributo que el resultado no tiene lo excluye', () => {
    expect(
      applyFilters(list, normalizeFilters({ attributes: { shade: 'A2' } })).map(
        (c) => c.groupId,
      ),
    ).not.toContain('loose');
  });
});

describe('buildFacets', () => {
  it('cuenta marcas y valores de atributos con sus etiquetas', () => {
    const facets = buildFacets(
      [
        candidate({ groupId: '1', attributes: { shade: 'A2' } }),
        candidate({ groupId: '2', attributes: { shade: 'A2' } }),
        candidate({
          groupId: '3',
          brandSlug: 'marca-b',
          brandName: 'Marca B',
          attributes: {
            shade: 'A3',
            contentPerUnit: { amount: '1.80', unit: 'ML' },
          },
        }),
      ],
      new Map([['shade', 'Tono']]),
    );
    expect(facets.brands).toEqual([
      { slug: 'marca-a', name: 'Marca A', count: 2 },
      { slug: 'marca-b', name: 'Marca B', count: 1 },
    ]);
    expect(facets.attributes).toEqual([
      {
        key: 'contentPerUnit',
        label: 'contentPerUnit',
        values: [{ value: '1.8 ML', count: 1 }],
      },
      {
        key: 'shade',
        label: 'Tono',
        values: [
          { value: 'A2', count: 2 },
          { value: 'A3', count: 1 },
        ],
      },
    ]);
  });
});
