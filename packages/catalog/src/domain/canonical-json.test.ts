import { describe, expect, it } from 'vitest';
import { canonicalJson, contentHash } from './canonical-json.js';

describe('hash de contenido estable', () => {
  it('no depende del orden de las claves', () => {
    expect(contentHash({ a: 1, b: { c: 2, d: [1, 2] } })).toBe(
      contentHash({ b: { d: [1, 2], c: 2 }, a: 1 }),
    );
  });

  it('el orden de los arreglos sí cuenta', () => {
    expect(contentHash([1, 2])).not.toBe(contentHash([2, 1]));
  });

  it('distingue tipos y valores', () => {
    expect(contentHash({ a: 1 })).not.toBe(contentHash({ a: '1' }));
    expect(contentHash({ a: null })).not.toBe(contentHash({}));
  });

  it('serializa de forma canónica', () => {
    expect(canonicalJson({ b: 1, a: [true, null, 'x'] })).toBe(
      '{"a":[true,null,"x"],"b":1}',
    );
  });
});
