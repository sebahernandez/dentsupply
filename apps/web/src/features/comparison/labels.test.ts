import { describe, expect, it } from 'vitest';
import {
  describeLeftover,
  describePacks,
  describePlanWarning,
  describeRunWarning,
  describeVersusMinCost,
  formatAmount,
  formatClp,
} from './labels';

describe('formatAmount', () => {
  it.each([
    ['12400', '12.400'],
    ['0', '0'],
    ['1234567', '1.234.567'],
    ['12400.50', '12.400,5'],
    ['12400.00', '12.400'],
    ['-3000', '-3.000'],
  ])('formats %s as %s without going through floats', (value, expected) => {
    expect(formatAmount(value)).toBe(expected);
  });

  it('keeps what is not a decimal number as it came', () => {
    expect(formatAmount('abc')).toBe('abc');
  });

  it('puts the currency after the amount', () => {
    expect(formatClp('19000')).toBe('19.000 CLP');
  });
});

describe('describeVersusMinCost (HU-045 transparency)', () => {
  it('shows the extra cost and the suppliers saved', () => {
    expect(
      describeVersusMinCost({
        costDifference: '12400',
        suppliersFewer: 3,
        differentCostedItems: false,
      }),
    ).toBe('+12.400 con 3 proveedores menos');
    expect(
      describeVersusMinCost({
        costDifference: '500',
        suppliersFewer: 1,
        differentCostedItems: false,
      }),
    ).toBe('+500 con 1 proveedor menos');
  });

  it('also reads a saving, the same suppliers or more suppliers', () => {
    expect(
      describeVersusMinCost({
        costDifference: '-3000',
        suppliersFewer: 2,
        differentCostedItems: false,
      }),
    ).toBe('-3.000 con 2 proveedores menos');
    expect(
      describeVersusMinCost({
        costDifference: '0',
        suppliersFewer: 0,
        differentCostedItems: false,
      }),
    ).toBe('+0 con la misma cantidad de proveedores');
    expect(
      describeVersusMinCost({
        costDifference: '1000',
        suppliersFewer: -1,
        differentCostedItems: true,
      }),
    ).toBe('+1.000 con 1 proveedor más');
  });
});

describe('packs and leftovers', () => {
  it('names the whole packs the offer needs', () => {
    expect(describePacks('2', 'caja')).toBe('2 cajas');
    expect(describePacks('1', 'caja')).toBe('1 caja');
    expect(describePacks('3', 'unidad')).toBe('3 unidades');
    expect(describePacks('2', 'pack')).toBe('2 packs');
    expect(describePacks('2', null)).toBe('2 envases');
    expect(describePacks('1', null)).toBe('1 envase');
  });

  it('shows what is left over, which is also paid', () => {
    expect(describeLeftover({ amount: '20', unit: 'unidad' })).toBe(
      'Sobrante: 20 unidades',
    );
  });
});

describe('warnings', () => {
  it('says what makes a total incomplete, outdated or mixed', () => {
    expect(
      describePlanWarning({
        code: 'INCOMPLETE_TOTAL',
        missingItems: 2,
        unpricedItems: 1,
      }),
    ).toBe(
      'Total incompleto: 2 ítems sin oferta asignada y 1 ítem con precio por consultar.',
    );
    expect(describePlanWarning({ code: 'STALE_PRICES', lines: 1 })).toMatch(
      /1 precio desactualizado/,
    );
    expect(
      describePlanWarning({ code: 'MIXED_TAX', statuses: ['INCLUDED'] }),
    ).toMatch(/mezcla precios con y sin IVA/);
    expect(describePlanWarning({ code: 'NOT_SEARCHED', items: 2 })).toMatch(
      /2 ítems quedaron sin búsqueda/,
    );
  });

  it('says what a run warns about, "sin búsqueda" never being "sin ofertas"', () => {
    const text = describeRunWarning({
      code: 'ITEMS_WITHOUT_SEARCH',
      items: 2,
      versionSearchStatus: 'PARTIAL',
    });
    expect(text).toMatch(/2 ítems figuran sin búsqueda/);
    expect(text).toMatch(/no «sin ofertas»/);
    expect(
      describeRunWarning({ code: 'VARIANT_CHOICE_REQUIRED', items: 1 }),
    ).toMatch(/1 ítem necesita que elijas variante/);
  });
});
