import { describe, expect, it } from 'vitest';
import { computePacks } from './pack-math.js';
import { cajas, unidades } from './test-helpers.js';

const caja25 = { packType: 'caja', unitsPerPack: 25, unitType: 'unidad' };

describe('envases enteros (HU-044)', () => {
  it('pide cajas de la oferta: usa su cantidad', () => {
    expect(
      computePacks('2', cajas, {
        packType: 'caja',
        unitsPerPack: null,
        unitType: null,
      }),
    ).toEqual({
      ok: true,
      packs: '2',
      leftover: null,
    });
  });

  it('redondea hacia arriba al envase entero y muestra el sobrante', () => {
    expect(computePacks('30', unidades, caja25)).toEqual({
      ok: true,
      packs: '2',
      leftover: { amount: '20', unit: 'unidad' },
    });
  });

  it('una cantidad exacta no deja sobrante', () => {
    expect(computePacks('50', unidades, caja25)).toEqual({
      ok: true,
      packs: '2',
      leftover: null,
    });
  });

  it('cantidades decimales también se redondean hacia arriba', () => {
    expect(
      computePacks('1.5', cajas, {
        packType: 'caja',
        unitsPerPack: null,
        unitType: null,
      }),
    ).toMatchObject({
      packs: '2',
    });
  });

  it('acepta la unidad propia de la presentación (jeringas)', () => {
    expect(
      computePacks(
        '3',
        { canonical: 'jeringa', kind: 'PACKAGING' },
        { packType: 'caja', unitsPerPack: 10, unitType: 'jeringa' },
      ),
    ).toMatchObject({ ok: true, packs: '1' });
  });

  it.each([
    [
      'unidades sin unidades por envase conocidas',
      unidades,
      { packType: 'caja', unitsPerPack: null, unitType: null },
    ],
    [
      'otro tipo de envase',
      { canonical: 'pack', kind: 'PACKAGING' as const },
      caja25,
    ],
    ['una medida', { canonical: 'kg', kind: 'MEASURE' as const }, caja25],
    ['sin unidad escrita', null, caja25],
    [
      'otra unidad contada',
      { canonical: 'aguja', kind: 'PACKAGING' as const },
      { packType: 'caja', unitsPerPack: 10, unitType: 'jeringa' },
    ],
  ])('no es calculable con %s', (_name, requested, pack) => {
    expect(computePacks('30', requested, pack)).toEqual({ ok: false });
  });
});
