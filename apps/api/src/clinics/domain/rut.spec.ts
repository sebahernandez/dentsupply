import { describe, expect, it } from 'vitest';
import { computeCheckDigit, normalizeRut } from './rut.js';

describe('RUT validation (módulo 11)', () => {
  it('accepts common formats and normalizes them', () => {
    expect(normalizeRut('12.345.678-5')).toBe('12345678-5');
    expect(normalizeRut('12345678-5')).toBe('12345678-5');
    expect(normalizeRut('123456785')).toBe('12345678-5');
    expect(normalizeRut('  12.345.678-5  ')).toBe('12345678-5');
    expect(normalizeRut('12.345.6785')).toBe('12345678-5');
    expect(normalizeRut('7.654.321-6')).toBe('7654321-6');
  });

  it('handles a K check digit in either case', () => {
    expect(computeCheckDigit('76354771')).toBe('K');
    expect(normalizeRut('76.354.771-K')).toBe('76354771-K');
    expect(normalizeRut('76354771-k')).toBe('76354771-K');
    expect(normalizeRut('6.000.000-K')).toBe('6000000-K');
  });

  it('handles a 0 check digit', () => {
    expect(computeCheckDigit('10000004')).toBe('0');
    expect(normalizeRut('10.000.004-0')).toBe('10000004-0');
  });

  it('rejects a wrong check digit', () => {
    expect(normalizeRut('12.345.678-9')).toBeNull();
    expect(normalizeRut('12345678-K')).toBeNull();
    expect(normalizeRut('76354771-5')).toBeNull();
    expect(normalizeRut('10000004-K')).toBeNull();
  });

  it('rejects malformed values', () => {
    for (const value of [
      '',
      '   ',
      'abc',
      '12.345.678',
      '1234567-',
      '123456-4',
      '123456789-5',
      '1.2345.678-5',
      '12,345,678-5',
      '12.345.678--5',
      '12-345-678-5',
      '12.345.678-55',
    ]) {
      expect(normalizeRut(value), value).toBeNull();
    }
  });
});
