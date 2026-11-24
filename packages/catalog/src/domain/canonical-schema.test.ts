import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCanonicalFile, type CanonicalFile } from './canonical-schema.js';

const base = (): CanonicalFile => ({
  version: 1,
  categories: [
    {
      key: 'resina-compuesta',
      name: 'Resina compuesta',
      attributes: [
        {
          key: 'shade',
          label: 'Tono',
          type: 'enum',
          values: [
            { value: 'A1', aliases: ['A-1'] },
            { value: 'A2', aliases: [] },
          ],
        },
        {
          key: 'contentPerUnit',
          label: 'Contenido',
          type: 'content',
          unit: 'G',
        },
      ],
    },
  ],
  products: [
    {
      key: 'resina-ejemplo',
      name: 'Resina Ejemplo',
      brand: 'marca-ejemplo-a',
      line: 'Ejemplo Flow',
      lineAliases: [],
      category: 'resina-compuesta',
      variants: [
        {
          key: 'resina-ejemplo-a1',
          attributes: {
            shade: 'A1',
            contentPerUnit: { amount: '4', unit: 'G' },
          },
          identifiers: {
            gtin: ['7800000000016'],
            manufacturerCodes: ['EJ-001'],
          },
        },
        {
          key: 'resina-ejemplo-a2',
          attributes: {
            shade: 'A2',
            contentPerUnit: { amount: '4', unit: 'G' },
          },
          identifiers: { gtin: [], manufacturerCodes: [] },
        },
      ],
    },
  ],
});

const parse = (file: unknown) => parseCanonicalFile(JSON.stringify(file));
const mutate = (fn: (file: CanonicalFile) => void) => {
  const file = base();
  fn(file);
  return file;
};

describe('HU-026 archivo del catálogo canónico', () => {
  it('el archivo versionado del repositorio es válido', () => {
    const content = readFileSync(
      new URL('../../../../data/catalog/canonical.json', import.meta.url),
      'utf8',
    );
    const file = parseCanonicalFile(content);
    expect(file.categories.length).toBeGreaterThan(0);
    expect(file.products.flatMap((p) => p.variants).length).toBeGreaterThan(0);
  });

  it('acepta un archivo mínimo válido', () => {
    expect(parse(base()).products[0]?.variants).toHaveLength(2);
  });

  it.each<[string, (file: CanonicalFile) => void, RegExp]>([
    [
      'categoría duplicada',
      (f) => f.categories.push(f.categories[0]!),
      /duplicate category/,
    ],
    [
      'producto duplicado',
      (f) => f.products.push(f.products[0]!),
      /duplicate product/,
    ],
    [
      'variante duplicada',
      (f) => {
        f.products[0]!.variants[1]!.key = 'resina-ejemplo-a1';
      },
      /duplicate variant/,
    ],
    [
      'categoría desconocida',
      (f) => {
        f.products[0]!.category = 'otra';
      },
      /unknown category/,
    ],
    [
      'atributo que no es de la categoría',
      (f) => {
        f.products[0]!.variants[0]!.attributes.tamano = 'M';
      },
      /not an attribute/,
    ],
    [
      'valor no permitido',
      (f) => {
        f.products[0]!.variants[0]!.attributes.shade = 'Z9';
      },
      /not an allowed value/,
    ],
    [
      'alias usado como valor canónico',
      (f) => {
        f.products[0]!.variants[0]!.attributes.shade = 'A-1';
      },
      /not an allowed value/,
    ],
    [
      'unidad de contenido distinta de la categoría',
      (f) => {
        f.products[0]!.variants[0]!.attributes.contentPerUnit = {
          amount: '4',
          unit: 'ML',
        };
      },
      /must be \{ "amount"/,
    ],
    [
      'variante sin atributos clínicos',
      (f) => {
        f.products[0]!.variants[0]!.attributes = {};
      },
      /at least one clinical attribute/,
    ],
    [
      'dos variantes con la misma identidad clínica',
      (f) => {
        f.products[0]!.variants[1]!.attributes = {
          shade: 'A1',
          contentPerUnit: { amount: '4.0', unit: 'G' },
        };
      },
      /same clinical attributes/,
    ],
    [
      'GTIN inválido',
      (f) => {
        f.products[0]!.variants[0]!.identifiers.gtin = ['7800000000017'];
      },
      /not a valid GTIN/,
    ],
    [
      'GTIN repetido en otra variante',
      (f) => {
        f.products[0]!.variants[1]!.identifiers.gtin = ['7800000000016'];
      },
      /already belongs/,
    ],
    [
      'código de fabricante repetido en la misma marca',
      (f) => {
        f.products[0]!.variants[1]!.identifiers.manufacturerCodes = ['ej 001'];
      },
      /already belongs/,
    ],
    [
      'alias ambiguo entre dos valores',
      (f) => {
        const attribute = f.categories[0]!.attributes[0]!;
        if (attribute.type === 'enum') attribute.values[1]!.aliases = ['a-1'];
      },
      /ambiguous/,
    ],
    [
      'línea de producto repetida en la misma marca',
      (f) => {
        f.products.push({
          ...f.products[0]!,
          key: 'otro',
          variants: [{ ...f.products[0]!.variants[1]!, key: 'otro-v' }],
        });
      },
      /already used/,
    ],
  ])('rechaza %s', (_name, change, message) => {
    expect(() => parse(mutate(change))).toThrow(message);
  });

  it('rechaza JSON mal formado y versiones desconocidas', () => {
    expect(() => parseCanonicalFile('{')).toThrow(/not valid JSON/);
    expect(() => parse({ ...base(), version: 2 })).toThrow(
      /Invalid canonical catalog/,
    );
  });

  it('un mismo código de fabricante en marcas distintas es válido', () => {
    const file = mutate((f) => {
      f.products.push({
        key: 'otra',
        name: 'Otra',
        brand: 'marca-ejemplo-b',
        line: 'Otra Línea',
        lineAliases: [],
        category: 'resina-compuesta',
        variants: [
          {
            key: 'otra-a1',
            attributes: { shade: 'A1' },
            identifiers: { gtin: [], manufacturerCodes: ['EJ-001'] },
          },
        ],
      });
    });
    expect(() => parse(file)).not.toThrow();
  });
});
