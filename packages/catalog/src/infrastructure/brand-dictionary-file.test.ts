import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseBrandDictionaryFile } from './brand-dictionary-file.js';

const file = (brands: unknown) => JSON.stringify({ version: 1, brands });

describe('archivo del diccionario de marcas', () => {
  it('el archivo versionado del repositorio es válido', () => {
    const content = readFileSync(
      new URL('../../../../data/catalog/brands.json', import.meta.url),
      'utf8',
    );
    const parsed = parseBrandDictionaryFile(content);
    expect(parsed.brands.length).toBeGreaterThan(0);
  });

  it('aplica valores por defecto a los alias', () => {
    expect(
      parseBrandDictionaryFile(file([{ slug: 'marca-a', name: 'Marca A' }]))
        .brands[0]?.aliases,
    ).toEqual([]);
  });

  it.each([
    ['JSON inválido', '{nope', /not valid JSON/],
    [
      'versión desconocida',
      JSON.stringify({ version: 2, brands: [] }),
      /Invalid brand dictionary/,
    ],
    ['slug inválido', file([{ slug: 'Marca A', name: 'A' }]), /kebab-case/],
    [
      'nombre vacío',
      file([{ slug: 'a', name: ' ' }]),
      /Invalid brand dictionary/,
    ],
    [
      'slug duplicado',
      file([
        { slug: 'a', name: 'A' },
        { slug: 'a', name: 'B' },
      ]),
      /duplicate slug/,
    ],
    [
      'alias que choca con otra marca (ignorando tildes)',
      file([
        { slug: 'a', name: 'Marca Á' },
        { slug: 'b', name: 'B', aliases: ['marca a'] },
      ]),
      /collides/,
    ],
  ])('rechaza: %s', (_name, content, message) => {
    expect(() => parseBrandDictionaryFile(content)).toThrow(message);
  });
});
