import { describe, expect, it } from 'vitest';
import { BrandDictionary } from './brand-dictionary.js';
import {
  NORMALIZER_VERSION,
  effectiveNormalization,
  normalizePublication,
  sameNormalization,
} from './normalizer.js';

const dictionary = new BrandDictionary([
  {
    id: 'b-a',
    slug: 'marca-ejemplo-a',
    name: 'Marca Ejemplo A',
    aliases: ['MEA', 'Marca-Ejemplo A'],
  },
  {
    id: 'b-b',
    slug: 'marca-ejemplo-b',
    name: 'Marca Ejemplo B',
    aliases: ['Ejemplo Bé'],
  },
  { id: 'b-x', slug: 'marca-x', name: 'Marca X', aliases: ['Shared'] },
  { id: 'b-y', slug: 'marca-y', name: 'Marca Y', aliases: ['shared'] },
]);

const brandOf = (brandRaw: string | null) =>
  normalizePublication({ title: 'Caja x 50', brandRaw }, dictionary);

describe('normalizePublication: marca', () => {
  it.each([
    ['Marca Ejemplo A'],
    ['MARCA EJEMPLO A'],
    ['marca ejemplo a'],
    ['  Marca   Ejemplo   A '],
    ['marca-ejemplo-a'],
  ])('Marca normalizada: «%s» (otra capitalización)', (raw) => {
    expect(brandOf(raw)).toMatchObject({
      brandMatch: 'NORMALIZED',
      brandId: 'b-a',
    });
  });

  it.each([['MEA'], ['mea'], ['Marca-Ejemplo A']])(
    'Marca normalizada: alias «%s»',
    (raw) => {
      expect(brandOf(raw).brandId).toBe('b-a');
    },
  );

  it('ignora tildes al comparar', () => {
    expect(brandOf('Ejemplo Be').brandId).toBe('b-b');
    expect(brandOf('EJEMPLO BÉ').brandId).toBe('b-b');
  });

  it.each([['Marca Desconocida'], ['Marca Ejemplo'], [''], ['   '], [null]])(
    'Marca desconocida: «%s» no se adivina',
    (raw) => {
      expect(brandOf(raw)).toMatchObject({
        brandMatch: 'UNNORMALIZED',
        brandId: null,
      });
    },
  );

  it('un alias que pertenece a dos marcas no coincide con ninguna', () => {
    expect(brandOf('Shared').brandMatch).toBe('UNNORMALIZED');
  });
});

describe('normalizePublication', () => {
  it('guarda la versión del normalizador', () => {
    expect(brandOf('MEA').normalizerVersion).toBe(NORMALIZER_VERSION);
  });

  it('combina marca y presentación', () => {
    expect(
      normalizePublication(
        { title: 'Anestesia caja 50 carpules 1,8 ml', brandRaw: 'mea' },
        dictionary,
      ),
    ).toEqual({
      normalizerVersion: NORMALIZER_VERSION,
      brandMatch: 'NORMALIZED',
      brandId: 'b-a',
      packType: 'caja',
      unitsPerPack: 50,
      unitType: 'carpule',
      contentPerUnit: '1.8',
      contentUnit: 'ML',
      needsReview: [],
    });
  });

  it('sameNormalization compara todos los campos', () => {
    const a = brandOf('MEA');
    expect(sameNormalization(a, { ...a })).toBe(true);
    expect(sameNormalization(a, { ...a, unitsPerPack: 51 })).toBe(false);
    expect(
      sameNormalization(a, { ...a, needsReview: ['UNKNOWN_PACK_SIZE'] }),
    ).toBe(false);
  });
});

describe('effectiveNormalization', () => {
  const auto = brandOf('MEA');
  const none = {
    brandId: null,
    packType: null,
    unitsPerPack: null,
    unitType: null,
    contentPerUnit: null,
    contentUnit: null,
  } as const;

  it('sin correcciones usa la normalización automática', () => {
    expect(effectiveNormalization(auto, none).unitsPerPack).toBe(50);
  });

  it('Corrección manual prevalece sobre la automática', () => {
    const result = effectiveNormalization(auto, {
      ...none,
      unitsPerPack: 100,
      brandId: 'b-b',
    });
    expect(result).toMatchObject({
      unitsPerPack: 100,
      brandId: 'b-b',
      packType: 'caja',
    });
  });

  it('el contenido se corrige junto con su unidad', () => {
    const withContent = {
      ...auto,
      contentPerUnit: '1.8',
      contentUnit: 'ML' as const,
    };
    expect(
      effectiveNormalization(withContent, {
        ...none,
        contentPerUnit: '2.2',
        contentUnit: 'ML',
      }),
    ).toMatchObject({ contentPerUnit: '2.2', contentUnit: 'ML' });
    expect(
      effectiveNormalization(withContent, { ...none, contentPerUnit: '2.2' }),
    ).toMatchObject({ contentPerUnit: '1.8', contentUnit: 'ML' });
  });
});
