import { describe, expect, it } from 'vitest';
import {
  isValidGtin,
  normalizeGtin,
  normalizeManufacturerCode,
} from './identifiers.js';

describe('normalizeGtin', () => {
  it.each([
    ['4006381333931', '04006381333931'],
    ['4006 3813 3393 1', '04006381333931'],
    ['4006381333931'.replace(/(\d{4})/g, '$1-'), '04006381333931'],
    ['7800000000016', '07800000000016'],
    ['96385074', '00000096385074'],
  ])('acepta %s', (raw, expected) => {
    expect(normalizeGtin(raw)).toBe(expected);
  });

  it.each([
    ['dígito verificador incorrecto', '4006381333932'],
    ['largo inválido', '12345'],
    ['letras', '40063813339AB'],
    ['vacío', ''],
  ])('rechaza %s', (_name, raw) => {
    expect(normalizeGtin(raw)).toBeNull();
    expect(isValidGtin(raw)).toBe(false);
  });

  it('un valor ausente no es un identificador', () => {
    expect(normalizeGtin(null)).toBeNull();
    expect(normalizeGtin(undefined)).toBeNull();
  });
});

describe('normalizeManufacturerCode', () => {
  it('ignora mayúsculas, espacios y puntuación', () => {
    expect(normalizeManufacturerCode('ref-123 a')).toBe('REF123A');
    expect(normalizeManufacturerCode('REF.123/A')).toBe('REF123A');
  });

  it('un código demasiado corto no es un identificador', () => {
    expect(normalizeManufacturerCode('A1')).toBeNull();
    expect(normalizeManufacturerCode('--')).toBeNull();
    expect(normalizeManufacturerCode(null)).toBeNull();
  });
});
