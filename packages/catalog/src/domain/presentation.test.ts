import { describe, expect, it } from 'vitest';
import {
  parsePresentation,
  recognizeUnit,
  type Presentation,
} from './presentation.js';

type Expected = Partial<Presentation>;

const UNKNOWN: Presentation = {
  packType: null,
  unitsPerPack: null,
  unitType: null,
  contentPerUnit: null,
  contentUnit: null,
  needsReview: [],
};

// [title, expected fields (everything else must be null / empty)]
const cases: [string, Expected][] = [
  // --- Presentación completa -------------------------------------------
  [
    'Caja 50 carpules 1,8 ml',
    {
      packType: 'caja',
      unitsPerPack: 50,
      unitType: 'carpule',
      contentPerUnit: '1.8',
      contentUnit: 'ML',
    },
  ],
  [
    'ANESTESIA LIDOCAÍNA 2% CAJA 50 CARPULES 1.8 ML',
    {
      packType: 'caja',
      unitsPerPack: 50,
      unitType: 'carpule',
      contentPerUnit: '1.8',
      contentUnit: 'ML',
    },
  ],
  [
    'Cajas de 50 cápsulas',
    { packType: 'caja', unitsPerPack: 50, unitType: 'cápsula' },
  ],
  [
    'Amalgama caja x 50 capsulas',
    { packType: 'caja', unitsPerPack: 50, unitType: 'cápsula' },
  ],
  [
    'Bolsa 100 sobres',
    { packType: 'bolsa', unitsPerPack: 100, unitType: 'sobre' },
  ],
  [
    'Pack de 10 jeringas 3 g',
    {
      packType: 'pack',
      unitsPerPack: 10,
      unitType: 'jeringa',
      contentPerUnit: '3',
      contentUnit: 'G',
    },
  ],
  // --- Conteos: x50, unidades -------------------------------------------
  ['Guantes de nitrilo x50', { unitsPerPack: 50 }],
  ['Guantes de nitrilo X 100', { unitsPerPack: 100 }],
  ['Algodón rollo x 300', { packType: 'rollo', unitsPerPack: 300 }],
  ['Mascarillas 50 unidades', { unitsPerPack: 50, unitType: 'unidad' }],
  ['Baberos 500 uds', { unitsPerPack: 500, unitType: 'unidad' }],
  ['Cuña de madera 100 unid', { unitsPerPack: 100, unitType: 'unidad' }],
  ['Puntas de papel 200 piezas', { unitsPerPack: 200, unitType: 'unidad' }],
  ['Fresas 1.000 unidades', { unitsPerPack: 1000, unitType: 'unidad' }],
  [
    'Caja x 50 unidades',
    { packType: 'caja', unitsPerPack: 50, unitType: 'unidad' },
  ],
  [
    'Pack x 2 jeringas',
    { packType: 'pack', unitsPerPack: 2, unitType: 'jeringa' },
  ],
  [
    'Caja 12 frascos 30 ml',
    {
      packType: 'caja',
      unitsPerPack: 12,
      unitType: 'frasco',
      contentPerUnit: '30',
      contentUnit: 'ML',
    },
  ],
  ['Kit 3 jeringas', { unitsPerPack: 3, unitType: 'jeringa' }],
  // --- Count times content ---------------------------------------------
  [
    'Caja 50x1,8 ml',
    {
      packType: 'caja',
      unitsPerPack: 50,
      contentPerUnit: '1.8',
      contentUnit: 'ML',
    },
  ],
  [
    'Anestesia 50 x 1.8ml',
    { unitsPerPack: 50, contentPerUnit: '1.8', contentUnit: 'ML' },
  ],
  [
    'Composite jeringa 4 g x 3',
    {
      unitType: 'jeringa',
      unitsPerPack: 3,
      contentPerUnit: '4',
      contentUnit: 'G',
    },
  ],
  // --- Unidades base: exactitud -----------------------------------------
  [
    'Jeringa 4 g',
    {
      packType: 'jeringa',
      unitType: 'jeringa',
      contentPerUnit: '4',
      contentUnit: 'G',
      needsReview: ['UNKNOWN_PACK_SIZE'],
    },
  ],
  [
    'Resina jeringa 4gr',
    {
      packType: 'jeringa',
      unitType: 'jeringa',
      contentPerUnit: '4',
      contentUnit: 'G',
      needsReview: ['UNKNOWN_PACK_SIZE'],
    },
  ],
  [
    'Cemento 1,5 kg',
    {
      contentPerUnit: '1500',
      contentUnit: 'G',
      needsReview: ['UNKNOWN_PACK_SIZE'],
    },
  ],
  [
    'Polvo 250 mg',
    {
      contentPerUnit: '0.25',
      contentUnit: 'G',
      needsReview: ['UNKNOWN_PACK_SIZE'],
    },
  ],
  [
    'Sellador 0,1 mg',
    {
      contentPerUnit: '0.0001',
      contentUnit: 'G',
      needsReview: ['UNKNOWN_PACK_SIZE'],
    },
  ],
  [
    'Solución 1 l',
    {
      contentPerUnit: '1000',
      contentUnit: 'ML',
      needsReview: ['UNKNOWN_PACK_SIZE'],
    },
  ],
  [
    'Solución 2,5 lt',
    {
      contentPerUnit: '2500',
      contentUnit: 'ML',
      needsReview: ['UNKNOWN_PACK_SIZE'],
    },
  ],
  [
    'Hipoclorito 0,25 litros',
    {
      contentPerUnit: '250',
      contentUnit: 'ML',
      needsReview: ['UNKNOWN_PACK_SIZE'],
    },
  ],
  [
    'Frasco 10 cc',
    {
      packType: 'frasco',
      contentPerUnit: '10',
      contentUnit: 'ML',
      needsReview: ['UNKNOWN_PACK_SIZE'],
    },
  ],
  [
    'Hilo retractor 5 cm',
    {
      contentPerUnit: '50',
      contentUnit: 'MM',
      needsReview: ['UNKNOWN_PACK_SIZE'],
    },
  ],
  [
    'Matriz 0,05 mm x 100',
    { unitsPerPack: 100, contentPerUnit: '0.05', contentUnit: 'MM' },
  ],
  [
    'Cinta 2 m rollo x 12',
    {
      packType: 'rollo',
      unitsPerPack: 12,
      contentPerUnit: '2000',
      contentUnit: 'MM',
    },
  ],
  [
    'Ácido 37% jeringa 1.8ml',
    {
      packType: 'jeringa',
      unitType: 'jeringa',
      contentPerUnit: '1.8',
      contentUnit: 'ML',
      needsReview: ['UNKNOWN_PACK_SIZE'],
    },
  ],
  // Concentrations are not contents.
  [
    'Lidocaína 20 mg/ml caja x 50 carpules 1,8 ml',
    {
      packType: 'caja',
      unitsPerPack: 50,
      unitType: 'carpule',
      contentPerUnit: '1.8',
      contentUnit: 'ML',
    },
  ],
  // --- Tamaño de envase no declarado ------------------------------------
  ['Adhesivo universal', { needsReview: ['UNKNOWN_PACK_SIZE'] }],
  ['Espejo bucal Nº 5', { needsReview: ['UNKNOWN_PACK_SIZE'] }],
  [
    'Caja de guantes talla M',
    { packType: 'caja', needsReview: ['UNKNOWN_PACK_SIZE'] },
  ],
  [
    'Frasco 30 ml',
    {
      packType: 'frasco',
      contentPerUnit: '30',
      contentUnit: 'ML',
      needsReview: ['UNKNOWN_PACK_SIZE'],
    },
  ],
  ['', { needsReview: ['UNKNOWN_PACK_SIZE'] }],
  // --- Ambigüedad / contradicción ---------------------------------------
  [
    'Caja x 50 carpules x 100',
    {
      packType: 'caja',
      unitsPerPack: null,
      needsReview: ['AMBIGUOUS_PRESENTATION'],
    },
  ],
  [
    'Caja 50 unidades x 100 unidades',
    { packType: 'caja', needsReview: ['AMBIGUOUS_PRESENTATION'] },
  ],
  [
    'Pack 10 x 5 unidades',
    { packType: 'pack', needsReview: ['AMBIGUOUS_PRESENTATION'] },
  ],
  [
    'Jeringa 4 g 5 g',
    {
      packType: 'jeringa',
      unitType: 'jeringa',
      contentPerUnit: null,
      needsReview: ['UNKNOWN_PACK_SIZE', 'AMBIGUOUS_PRESENTATION'],
    },
  ],
  [
    'Cemento 15 g líquido 10 ml',
    { needsReview: ['UNKNOWN_PACK_SIZE', 'AMBIGUOUS_PRESENTATION'] },
  ],
  [
    'Aguja 27G 25 mm x 100',
    {
      unitsPerPack: 100,
      unitType: 'aguja',
      needsReview: ['AMBIGUOUS_PRESENTATION'],
    },
  ],
  [
    'Caja bolsa 50 unidades',
    { unitsPerPack: 50, needsReview: ['AMBIGUOUS_PRESENTATION'] },
  ],
  [
    'Caja jeringa 4 g',
    {
      packType: 'caja',
      unitType: 'jeringa',
      contentPerUnit: '4',
      contentUnit: 'G',
      needsReview: ['UNKNOWN_PACK_SIZE'],
    },
  ],
  [
    'Resina 1.800 g',
    { needsReview: ['UNKNOWN_PACK_SIZE', 'AMBIGUOUS_PRESENTATION'] },
  ],
  [
    'Polvo 0,000000001 g',
    { needsReview: ['UNKNOWN_PACK_SIZE', 'AMBIGUOUS_PRESENTATION'] },
  ],
  [
    'Caja 1,5 unidades',
    { packType: 'caja', needsReview: ['AMBIGUOUS_PRESENTATION'] },
  ],
];

describe('parsePresentation (tabla)', () => {
  it.each(cases)('«%s»', (title, expected) => {
    expect(parsePresentation(title)).toEqual({ ...UNKNOWN, ...expected });
  });

  it('cubre al menos 30 casos', () => {
    expect(cases.length).toBeGreaterThanOrEqual(30);
  });
});

describe('parsePresentation (reglas)', () => {
  it('Presentación completa: «caja 50 carpules 1,8 ml»', () => {
    expect(parsePresentation('caja 50 carpules 1,8 ml')).toEqual({
      packType: 'caja',
      unitsPerPack: 50,
      unitType: 'carpule',
      contentPerUnit: '1.8',
      contentUnit: 'ML',
      needsReview: [],
    });
  });

  it('Tamaño de envase no declarado: nunca vale 1 por defecto', () => {
    const result = parsePresentation('Jeringa 4 g');
    expect(result.unitsPerPack).toBeNull();
    expect(result.needsReview).toContain('UNKNOWN_PACK_SIZE');
  });

  it('Unidades convertidas sin pérdida: coma y punto dan el mismo valor', () => {
    expect(parsePresentation('Anestesia 1,8 ml').contentPerUnit).toBe('1.8');
    expect(parsePresentation('Anestesia 1.8 ml').contentPerUnit).toBe('1.8');
    expect(parsePresentation('Anestesia 1,8ML').contentPerUnit).toBe('1.8');
  });

  it('la conversión es exacta, sin errores de punto flotante', () => {
    // 0.1 + 0.2 style traps: 0,3 kg must be exactly 300 g, 0,7 l exactly 700 ml.
    expect(parsePresentation('Polvo 0,3 kg').contentPerUnit).toBe('300');
    expect(parsePresentation('Solución 0,7 l').contentPerUnit).toBe('700');
    expect(parsePresentation('Polvo 1,1 mg').contentPerUnit).toBe('0.0011');
  });

  it('Presentación ambigua: no elige una interpretación', () => {
    const result = parsePresentation('Caja x 50 carpules x 100');
    expect(result.unitsPerPack).toBeNull();
    expect(result.needsReview).toEqual(['AMBIGUOUS_PRESENTATION']);
  });

  it('el mismo dato repetido no es una contradicción', () => {
    expect(parsePresentation('Caja x50 - 50 unidades')).toMatchObject({
      packType: 'caja',
      unitsPerPack: 50,
      needsReview: [],
    });
  });

  it('es determinista', () => {
    const title = 'Caja 50 carpules 1,8 ml';
    expect(parsePresentation(title)).toEqual(parsePresentation(title));
  });
});

describe('recognizeUnit (unidad escrita sola, HU-025)', () => {
  it.each([
    ['cajas', 'caja', 'PACKAGING'],
    ['Caja', 'caja', 'PACKAGING'],
    ['UN', 'unidad', 'PACKAGING'],
    ['uds.', 'unidad', 'PACKAGING'],
    ['jeringas', 'jeringa', 'PACKAGING'],
    ['KG', 'kg', 'MEASURE'],
    ['ml', 'ml', 'MEASURE'],
  ])('reconoce %s', (text, canonical, kind) => {
    expect(recognizeUnit(text)).toEqual({ canonical, kind });
  });

  it.each(['', '   ', 'xyz', 'varios', '2-3', null, undefined])(
    'no adivina %s',
    (text) => {
      expect(recognizeUnit(text)).toBeNull();
    },
  );
});
