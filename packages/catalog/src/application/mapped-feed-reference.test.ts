import { describe, expect, it } from 'vitest';
import { referenceOf } from './mapped-feed.js';

describe('referenceOf (HU-053: referencia del ítem que falló)', () => {
  it('usa solo campos de identificación y los acota', () => {
    expect(referenceOf({ id: 42, title: 'contenido' })).toBe('42');
    expect(referenceOf({ sku: 'RES-A2', description: 'texto largo' })).toBe(
      'RES-A2',
    );
    expect(referenceOf({ id: 'x'.repeat(500) })).toHaveLength(200);
  });
  it('no inventa referencia ni devuelve contenido', () => {
    expect(referenceOf({ title: 'solo contenido' })).toBeUndefined();
    expect(referenceOf(null)).toBeUndefined();
    expect(referenceOf('texto')).toBeUndefined();
  });
});
