import { describe, expect, it } from 'vitest';
import { detectDelimiter, parseDelimited } from './csv.js';
import {
  CsvConvertError,
  convertCsv,
  parseDelimiterOption,
  parseHeaderMap,
  parseTaxFlag,
} from './csv-converter.js';

const bytes = (text: string) => new TextEncoder().encode(text);
const HEADER =
  'codigo_interno,nombre_producto,marca,precio_por_envase,incluye_iva,stock,codigo_barras_ean,codigo_fabricante,sku,url_producto';

describe('parseDelimited', () => {
  it('handles quotes, escaped quotes and embedded delimiters/newlines', () => {
    expect(parseDelimited('a,"b,c","say ""hi""","l1\nl2"\n', ',')).toEqual([
      ['a', 'b,c', 'say "hi"', 'l1\nl2'],
    ]);
  });

  it('splits CRLF, LF and a final record without newline', () => {
    expect(parseDelimited('a;b\r\nc;d\ne;f', ';')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
      ['e', 'f'],
    ]);
  });

  it('keeps empty cells and ignores a leading BOM character', () => {
    expect(parseDelimited('﻿a,,c\n', ',')).toEqual([['a', '', 'c']]);
  });
});

describe('detectDelimiter', () => {
  it('detects semicolon and comma, ignoring delimiters inside quotes', () => {
    expect(detectDelimiter('a;b;c\n1;2;3\n')).toBe(';');
    expect(detectDelimiter('a,b,c\n"1,5",2,3\n')).toBe(',');
    expect(detectDelimiter('a;b;"x,y,z,w"\n1;2;3\n')).toBe(';');
  });
});

describe('option parsers', () => {
  it('parses the delimiter option', () => {
    expect(parseDelimiterOption('tab')).toBe('\t');
    expect(parseDelimiterOption(';')).toBe(';');
    expect(() => parseDelimiterOption('|')).toThrow(CsvConvertError);
  });

  it('parses the IVA flag', () => {
    for (const yes of ['Sí', 'Si', 'si', 'S', 'true', '1', ' SÍ ']) {
      expect(parseTaxFlag(yes)).toBe(true);
    }
    for (const no of ['No', 'N', 'false', '0', 'NO']) {
      expect(parseTaxFlag(no)).toBe(false);
    }
    for (const unknown of ['', 'quizás', '2', 'n/a']) {
      expect(parseTaxFlag(unknown)).toBeUndefined();
    }
  });

  it('rejects map files that are not header -> template field objects', () => {
    expect(() => parseHeaderMap([])).toThrow(CsvConvertError);
    expect(() => parseHeaderMap({ A: 'nope' })).toThrow(/unknown field/);
    expect(parseHeaderMap({ A: 'sku' })).toEqual({ A: 'sku' });
  });
});

describe('convertCsv', () => {
  it('maps the template headers to the FILE_IMPORT shape', () => {
    const { output, summary } = convertCsv(
      bytes(
        `${HEADER}\nP-1,"Anestesia 1,8 ml",Anesim,29990,Sí,40,0210000000010,AN-1,SKU-1,https://x.example.test/p\n`,
      ),
    );
    expect(output).toEqual({
      complete: true,
      items: [
        {
          id: 'P-1',
          title: 'Anestesia 1,8 ml',
          brand: 'Anesim',
          price: '29990',
          priceIncludesTax: true,
          stock: '40',
          gtin: '0210000000010',
          manufacturerCode: 'AN-1',
          sku: 'SKU-1',
          url: 'https://x.example.test/p',
          currency: 'CLP',
        },
      ],
    });
    expect(summary).toMatchObject({
      delimiter: ',',
      rows: 1,
      emitted: 1,
      missingId: 0,
      missingTitle: 0,
      unmappedHeaders: [],
    });
  });

  it('never cleans or reinterprets prices', () => {
    const prices = [
      '$12.990',
      '12.990',
      '12,990',
      ' 12990 ',
      '$ 12 990',
      'abc',
    ];
    const csv = [
      HEADER,
      ...prices.map((p, i) => `P-${i},T${i},B,"${p}",,,,,,`),
    ].join('\n');
    const { output } = convertCsv(bytes(csv));
    expect(output.items.map((i) => i.price)).toEqual([
      '$12.990',
      '12.990',
      '12,990',
      '12990', // only trimmed
      '$ 12 990',
      'abc',
    ]);
  });

  it('omits empty cells and unknown IVA values', () => {
    const { output } = convertCsv(bytes(`${HEADER}\nP-1,T,,,quizás,,,,,\n`));
    expect(output.items[0]).toEqual({
      id: 'P-1',
      title: 'T',
      currency: 'CLP',
    });
  });

  it('emits rows without an id and counts them', () => {
    const { output, summary } = convertCsv(
      bytes(`${HEADER}\n,Sin código,B,100,,,,,,\nP-2,,B,100,,,,,,\n`),
    );
    expect(output.items).toHaveLength(2);
    expect(output.items[0]).not.toHaveProperty('id');
    expect(output.items[1]).not.toHaveProperty('title');
    expect(summary).toMatchObject({
      rows: 2,
      emitted: 2,
      missingId: 1,
      missingTitle: 1,
    });
  });

  it('skips fully blank lines', () => {
    const { summary } = convertCsv(
      bytes(`${HEADER}\n\nP-1,T,,,,,,,,\n,,,,,,,,,\n   \n`),
    );
    expect(summary).toMatchObject({ rows: 1, emitted: 1 });
  });

  it('maps headers case- and accent-insensitively and reports unmapped ones', () => {
    const csv =
      '﻿CÓDIGO ;descripcion;MARCA;Notas;Peso\r\nP-1;Resina;SimDent;x;y\r\n';
    const { output, summary } = convertCsv(
      new Uint8Array([0xef, 0xbb, 0xbf, ...bytes(csv.slice(1))]),
      {
        map: {
          Código: 'codigo_interno',
          Descripción: 'nombre_producto',
          marca: 'marca',
        },
      },
    );
    expect(summary.delimiter).toBe(';');
    expect(summary.unmappedHeaders).toEqual(['Notas', 'Peso']);
    expect(output.items).toEqual([
      { id: 'P-1', title: 'Resina', brand: 'SimDent', currency: 'CLP' },
    ]);
  });

  it('honors --delimiter, --currency and --complete', () => {
    const { output } = convertCsv(
      bytes(
        'codigo_interno\tnombre_producto\tprecio_por_envase\nP\tT\t19.99\n',
      ),
      { delimiter: '\t', currency: 'usd', complete: false },
    );
    expect(output.complete).toBe(false);
    expect(output.items[0]).toMatchObject({ price: '19.99', currency: 'USD' });
    expect(() =>
      convertCsv(bytes(`${HEADER}\n`), { currency: 'peso' }),
    ).toThrow(CsvConvertError);
  });

  it('falls back to windows-1252 for non UTF-8 bytes', () => {
    const latin1 = new Uint8Array([
      ...bytes('codigo_interno,nombre_producto\nP,Ion'),
      0xf3, // ó in windows-1252
      ...bytes('mero'),
    ]);
    const { output } = convertCsv(latin1);
    expect(output.items[0]?.title).toBe('Ionómero');
  });

  it('fails clearly without required columns, a header, or with clashing columns', () => {
    expect(() => convertCsv(bytes('marca,sku\nA,B\n'))).toThrow(
      /No column maps to codigo_interno/,
    );
    expect(() => convertCsv(bytes(''))).toThrow(/no header/);
    expect(() =>
      convertCsv(bytes('codigo_interno,nombre_producto,Nombre\nA,B,C\n'), {
        map: { Nombre: 'nombre_producto' },
      }),
    ).toThrow(/both map to/);
  });
});
