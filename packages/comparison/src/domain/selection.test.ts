import { describe, expect, it } from 'vitest';
import { checkAssignable, evaluateSelection } from './selection.js';
import { pickMinCost } from './strategies.js';
import { evaluated, offer, raw } from './test-helpers.js';

const items = () => [
  evaluated(
    raw(
      'i1',
      [
        offer({
          publicationId: 'a',
          supplierId: 'A',
          supplierName: 'A',
          price: '9000',
        }),
        offer({
          publicationId: 'b',
          supplierId: 'B',
          supplierName: 'B',
          price: '9800',
        }),
        offer({
          publicationId: 'u',
          supplierId: 'B',
          supplierName: 'B',
          price: '1',
          currency: 'USD',
        }),
        offer({
          publicationId: 'p',
          supplierId: 'B',
          supplierName: 'B',
          level: 'POSSIBLE',
          price: '1',
        }),
      ],
      { quantity: '1' },
    ),
  ),
];

describe('HU-047 selección', () => {
  it('solo acepta ofertas elegibles en la ejecución y no las de otra moneda', () => {
    const [item] = items();
    expect(checkAssignable(item!, 'a')).toBeNull();
    expect(checkAssignable(item!, 'p')).toBe('NOT_ELIGIBLE_IN_RUN');
    expect(checkAssignable(item!, 'zzz')).toBe('NOT_ELIGIBLE_IN_RUN');
    expect(checkAssignable(item!, 'u')).toBe('OTHER_CURRENCY');
  });

  it('recalcula al cambiar de oferta y marca solo lo distinto de la sugerencia', () => {
    const list = items();
    const suggestion = pickMinCost(list);
    const same = evaluateSelection(list, suggestion, suggestion);
    expect(same.lines[0]?.adjusted).toBe(false);
    expect(same.plan.knownTotal).toBe('9000');
    const changed = evaluateSelection(list, { i1: 'b' }, suggestion);
    expect(changed.lines[0]).toMatchObject({
      adjusted: true,
      suggestedPublicationId: 'a',
    });
    expect(changed.plan).toMatchObject({
      knownTotal: '9800',
      supplierCount: 1,
    });
    const empty = evaluateSelection(list, { i1: null }, suggestion);
    expect(empty.plan.coverage).toEqual({ covered: 0, total: 1 });
    expect(empty.lines[0]?.adjusted).toBe(true);
  });
});
