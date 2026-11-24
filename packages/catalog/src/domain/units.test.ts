import { describe, expect, it } from 'vitest';
import { D } from './decimal.js';
import { parseDecimalToken, toBaseUnit } from './units.js';

describe('parseDecimalToken', () => {
  it.each([
    ['50', false, '50'],
    ['1,8', false, '1.8'],
    ['1.8', false, '1.8'],
    ['0,500', false, '0.5'],
    ['1.000,5', false, '1000.5'],
    ['1,000.5', false, '1000.5'],
    ['1.000', true, '1000'],
    ['1.000.000', true, '1000000'],
  ])('%s -> %s', (token, integerOnly, expected) => {
    expect(parseDecimalToken(token, { integerOnly })?.toFixed()).toBe(expected);
  });

  it.each([
    ['1.800', false],
    ['1,5', true],
    ['1.5', true],
    ['1..5', false],
    ['1,2,3', false],
  ])('%s es ambiguo o inválido', (token, integerOnly) => {
    expect(parseDecimalToken(token, { integerOnly })).toBeNull();
  });
});

describe('toBaseUnit', () => {
  it.each([
    ['1.5', 'kg', '1500', 'G'],
    ['250', 'mg', '0.25', 'G'],
    ['2', 'l', '2000', 'ML'],
    ['1.8', 'ml', '1.8', 'ML'],
    ['3', 'cl', '30', 'ML'],
    ['2.5', 'cm', '25', 'MM'],
    ['1', 'm', '1000', 'MM'],
  ])('%s %s -> %s %s', (amount, unit, value, base) => {
    expect(toBaseUnit(new D(amount), unit)).toEqual({ value, unit: base });
  });

  it('una unidad desconocida no se convierte', () => {
    expect(toBaseUnit(new D(1), 'parsec')).toBeNull();
  });
});
