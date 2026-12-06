import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { mapFileItem } from '../infrastructure/file-feed.js';
import { normalizeGtin } from './identifiers.js';
import { convertCsv, parseHeaderMap } from './csv-converter.js';
import { assessPrice } from './offer.js';
import type { JsonValue } from './types.js';

const dir = new URL(
  '../../../../data/catalog/examples/pilot-sim/',
  import.meta.url,
);
const read = async (name: string) =>
  new Uint8Array(await readFile(fileURLToPath(new URL(name, dir))));

const convert = async (file: string, mapFile?: string) => {
  const map = mapFile
    ? parseHeaderMap(
        JSON.parse(new TextDecoder().decode(await read(mapFile))) as unknown,
      )
    : undefined;
  return convertCsv(await read(file), map ? { map } : {});
};

describe('pilot-sim sample catalogs', () => {
  it('converts the north file (comma, template headers)', async () => {
    const { output, summary } = await convert('proveedor-sim-norte.csv');
    expect(summary).toMatchObject({
      delimiter: ',',
      rows: 19,
      emitted: 19,
      missingId: 0,
      missingTitle: 0,
      unmappedHeaders: [],
    });
    expect(output.items.filter((i) => !('gtin' in i))).toHaveLength(1);
    expect(output.items[11]).toMatchObject({
      id: 'SN-0012',
      priceIncludesTax: true,
      brand: 'Anesim',
    });
    expect(output.items[11]?.title).toContain('1,8 ml');
  });

  it('converts the south file (semicolon, BOM, own headers) keeping prices raw', async () => {
    const { output, summary } = await convert(
      'proveedor-sim-sur.csv',
      'proveedor-sim-sur.map.json',
    );
    expect(summary).toMatchObject({
      delimiter: ';',
      rows: 20,
      emitted: 20,
      missingId: 0,
      unmappedHeaders: [],
    });
    expect(output.items[0]).toMatchObject({
      id: 'SS-0001',
      price: '$11.750',
      priceIncludesTax: false,
    });
    const ambiguous = output.items.filter(
      (item) =>
        assessPrice(mapFileItem(item as JsonValue).price, 'CLP').ambiguous,
    );
    expect(ambiguous.map((i) => i.price)).toEqual([
      '$11.750',
      '11.750',
      '$20.990',
      '18.500',
      '$25.200',
      '3.200',
      '$26.900',
    ]);
  });

  it('converts the center file with gaps and one row without id', async () => {
    const { output, summary } = await convert('proveedor-sim-centro.csv');
    expect(summary).toMatchObject({
      rows: 15,
      emitted: 15,
      missingId: 1,
      missingTitle: 0,
    });
    const noId = output.items.filter((i) => !('id' in i));
    expect(noId).toHaveLength(1);
    expect(mapFileItem(noId[0] as JsonValue).externalId).toBeNull();
    expect(output.items.filter((i) => !('price' in i))).toHaveLength(2);
    expect(output.items.filter((i) => !('brand' in i))).toHaveLength(2);
    expect(output.items.map((i) => i.stock)).toContain('Bajo pedido');
  });

  it('uses only valid GS1 restricted-circulation GTINs and example.test URLs', async () => {
    const files: [string, string | undefined][] = [
      ['proveedor-sim-norte.csv', undefined],
      ['proveedor-sim-sur.csv', 'proveedor-sim-sur.map.json'],
      ['proveedor-sim-centro.csv', undefined],
    ];
    for (const [file, map] of files) {
      const { output } = await convert(file, map);
      for (const item of output.items) {
        if (typeof item.gtin === 'string') {
          expect(item.gtin).toMatch(/^02\d{11}$/);
          expect(normalizeGtin(item.gtin)).not.toBeNull();
        }
        if (typeof item.url === 'string') {
          expect(item.url).toMatch(/^https:\/\/[a-z-]+\.example\.test\//);
        }
      }
    }
  });
});
