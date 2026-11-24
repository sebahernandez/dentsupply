import { describe, expect, it } from 'vitest';
import {
  attributeValuesEqual,
  extractAttributes,
  type AttributeDef,
} from './attributes.js';

const DEFS: AttributeDef[] = [
  {
    key: 'shade',
    label: 'Tono',
    type: 'enum',
    values: [
      { value: 'A1', aliases: ['A-1'] },
      { value: 'A2', aliases: ['A-2'] },
      { value: 'A3', aliases: [] },
      { value: 'A3.5', aliases: ['A3,5'] },
    ],
  },
  {
    key: 'concentration',
    label: 'Concentración',
    type: 'enum',
    values: [
      { value: '2%', aliases: ['2 por ciento'] },
      { value: '4%', aliases: [] },
    ],
  },
  { key: 'contentPerUnit', label: 'Contenido', type: 'content', unit: 'G' },
];

const input = (title: string | null, content?: [string, 'G' | 'ML']) => ({
  title,
  contentPerUnit: content?.[0] ?? null,
  contentUnit: content?.[1] ?? null,
});

describe('extractAttributes', () => {
  it('reconoce un valor permitido en el título', () => {
    const out = extractAttributes(
      DEFS,
      input('Resina Ejemplo tono A2 jeringa'),
    );
    expect(out.shade).toEqual({
      status: 'DECLARED',
      source: 'title',
      value: 'A2',
    });
  });

  it('reconoce un alias y devuelve el valor canónico', () => {
    const out = extractAttributes(DEFS, input('Resina Ejemplo A-1'));
    expect(out.shade).toMatchObject({ status: 'DECLARED', value: 'A1' });
  });

  it('A3.5 no cuenta también como A3', () => {
    const out = extractAttributes(DEFS, input('Resina color A3,5 4 g'));
    expect(out.shade).toMatchObject({ status: 'DECLARED', value: 'A3.5' });
  });

  it('lo no declarado queda desconocido y nunca se adivina', () => {
    const out = extractAttributes(DEFS, input('Resina Ejemplo jeringa'));
    expect(out.shade).toEqual({ status: 'UNDECLARED' });
    expect(out.concentration).toEqual({ status: 'UNDECLARED' });
    expect(out.contentPerUnit).toEqual({ status: 'UNDECLARED' });
  });

  it('dos valores distintos en el título son ambiguos y no se elige', () => {
    const out = extractAttributes(DEFS, input('Resina A1 y A2 surtido'));
    expect(out.shade).toEqual({
      status: 'AMBIGUOUS',
      candidates: ['A1', 'A2'],
    });
  });

  it('la concentración con porcentaje no se confunde con otros números', () => {
    expect(
      extractAttributes(DEFS, input('Anestesia 2 % caja 50')).concentration,
    ).toMatchObject({ status: 'DECLARED', value: '2%' });
    expect(
      extractAttributes(DEFS, input('Anestesia caja 2 unidades')).concentration,
    ).toEqual({ status: 'UNDECLARED' });
  });

  it('el contenido por unidad sale de la normalización efectiva', () => {
    const out = extractAttributes(DEFS, input('Resina', ['4', 'G']));
    expect(out.contentPerUnit).toEqual({
      status: 'DECLARED',
      source: 'normalization',
      value: { amount: '4', unit: 'G' },
    });
  });

  it('sin título solo cuenta la normalización', () => {
    const out = extractAttributes(DEFS, input(null));
    expect(out.shade).toEqual({ status: 'UNDECLARED' });
  });
});

describe('attributeValuesEqual', () => {
  it('compara cantidades con decimales exactos y la misma unidad', () => {
    expect(
      attributeValuesEqual(
        { amount: '4.0', unit: 'G' },
        { amount: '4', unit: 'G' },
      ),
    ).toBe(true);
    expect(
      attributeValuesEqual(
        { amount: '4', unit: 'G' },
        { amount: '4', unit: 'ML' },
      ),
    ).toBe(false);
    expect(attributeValuesEqual('A2', 'A2')).toBe(true);
    expect(attributeValuesEqual('A2', 'A3')).toBe(false);
  });
});
