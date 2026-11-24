import { describe, expect, it } from 'vitest';
import {
  codeKeyOf,
  foldAttributeValue,
  gtinKeyOf,
  isValidQueryText,
  normalizeQuery,
  queryFingerprint,
  usefulCharCount,
} from './query.js';

const SECRET = 'unit-test-secret-unit-test-secret-00';

describe('usefulCharCount', () => {
  it.each([
    ['a', 1],
    ['  a  ', 1],
    ['!!', 0],
    [' . ', 0],
    ['ab', 2],
    ['a b', 2],
    ['Ñu', 2],
    ['2%', 1],
  ])('cuenta %j como %i caracteres útiles', (text, count) => {
    expect(usefulCharCount(text)).toBe(count);
  });
});

describe('isValidQueryText', () => {
  it('exige al menos 2 caracteres útiles y a lo sumo 200', () => {
    expect(isValidQueryText('a')).toBe(false);
    expect(isValidQueryText('  ')).toBe(false);
    expect(isValidQueryText('--')).toBe(false);
    expect(isValidQueryText('a2')).toBe(true);
    expect(isValidQueryText('a'.repeat(200))).toBe(true);
    expect(isValidQueryText('a'.repeat(201))).toBe(false);
    // The limit applies to the trimmed text.
    expect(isValidQueryText(` ${'a'.repeat(200)} `)).toBe(true);
  });
});

describe('normalizeQuery', () => {
  it('ignora mayúsculas, tildes, puntuación y espacios repetidos', () => {
    expect(normalizeQuery('  RESÍNA,   Ejemplo-Flow ').folded).toBe(
      'resina ejemplo flow',
    );
  });

  it('calcula la clave de código y la de GTIN', () => {
    const q = normalizeQuery(' ej-flow a2 ');
    expect(q.codeKey).toBe('EJFLOWA2');
    expect(q.gtinKey).toBeNull();
    expect(normalizeQuery('07800000000016').gtinKey).toBe('7800000000016');
    expect(normalizeQuery('7800 0000 00016').gtinKey).toBe('7800000000016');
  });
});

describe('codeKeyOf y gtinKeyOf', () => {
  it('deja solo letras y dígitos en mayúsculas', () => {
    expect(codeKeyOf('Réf. ab-12 c')).toBe('REFAB12C');
  });

  it('solo reconoce códigos de barras de 8 a 14 dígitos', () => {
    expect(gtinKeyOf('1234567')).toBeNull();
    expect(gtinKeyOf('123456789012345')).toBeNull();
    expect(gtinKeyOf('ABC12345678')).toBeNull();
    expect(gtinKeyOf('00000000')).toBeNull();
  });
});

describe('foldAttributeValue', () => {
  it('compara contenidos sin importar coma, punto ni ceros', () => {
    expect(foldAttributeValue('1,8 ml')).toBe('1 8 ml');
    expect(foldAttributeValue('1.80 ML')).toBe('1 8 ml');
    expect(foldAttributeValue('4 g')).toBe('4 g');
    expect(foldAttributeValue('4.0 G')).toBe('4 g');
    expect(foldAttributeValue('A3.5')).toBe('a3 5');
  });
});

describe('queryFingerprint', () => {
  const fp = (text: string, filters = {}) =>
    queryFingerprint(SECRET, normalizeQuery(text, filters));

  it('es igual para la misma consulta normalizada y filtros', () => {
    expect(fp('Resina  FLOW')).toBe(fp('  resína flow '));
    expect(fp('resina', { attributes: { b: '4 g', a: 'A2' } })).toBe(
      fp('resina', { attributes: { a: 'a2', b: '4,0 G' } }),
    );
  });

  it('cambia con la consulta o con los filtros', () => {
    expect(fp('resina')).not.toBe(fp('resinas'));
    expect(fp('resina')).not.toBe(fp('resina', { brand: 'marca-ejemplo-a' }));
    expect(fp('resina', { brand: 'a' })).not.toBe(fp('resina', { brand: 'b' }));
  });

  it('no incluye la página y depende del secreto', () => {
    expect(fp('resina')).toBe(fp('resina'));
    expect(fp('resina')).not.toBe(
      queryFingerprint(
        'otro-secreto-otro-secreto-otro-0000',
        normalizeQuery('resina'),
      ),
    );
    expect(fp('resina')).toMatch(/^[0-9a-f]{64}$/);
    expect(fp('resina')).not.toContain('resina');
  });
});
