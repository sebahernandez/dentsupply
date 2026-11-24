import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SourceInfo } from '../domain/types.js';
import { FeedError, FileImportFeed, mapFileItem } from './file-feed.js';

const source: SourceInfo = {
  id: 's',
  kind: 'FILE_IMPORT',
  name: 'file',
  isPrivateIntegration: false,
  supplierId: 'p',
  supplierStatus: 'ACTIVE',
  status: 'ACTIVE',
  domain: null,
};

async function feedFor(content: string, info: SourceInfo = source) {
  const dir = await mkdtemp(join(tmpdir(), 'catalog-feed-'));
  const path = join(dir, 'items.json');
  await writeFile(path, content);
  return new FileImportFeed(path).open(info);
}

async function collect(stream: Awaited<ReturnType<typeof feedFor>>) {
  const out = [];
  for await (const batch of stream.batches()) out.push(...batch);
  return out;
}

describe('FileImportFeed', () => {
  it('lee un arreglo y lo considera completo', async () => {
    const stream = await feedFor(JSON.stringify([{ id: 'a', title: 'T' }]));
    expect(await collect(stream)).toHaveLength(1);
    expect(stream.complete).toBe(true);
  });

  it('lee { items, complete: false } como incompleto', async () => {
    const stream = await feedFor(
      JSON.stringify({ complete: false, items: [{ id: 'a' }] }),
    );
    expect(await collect(stream)).toHaveLength(1);
    expect(stream.complete).toBe(false);
  });

  it.each([
    ['JSON inválido', '{nope'],
    ['estructura inválida', '{"foo": 1}'],
    ['complete no booleano', '{"items": [], "complete": "yes"}'],
  ])('falla con %s', async (_name, content) => {
    await expect(feedFor(content)).rejects.toThrow(FeedError);
  });

  it('falla si el archivo no existe', async () => {
    await expect(
      new FileImportFeed('/nonexistent/items.json').open(source),
    ).rejects.toThrow(FeedError);
  });

  it('solo sirve fuentes FILE_IMPORT', async () => {
    await expect(feedFor('[]', { ...source, kind: 'SHOPIFY' })).rejects.toThrow(
      FeedError,
    );
  });
});

describe('mapFileItem', () => {
  it('mapea los campos y conserva el original completo', () => {
    const raw = {
      id: 7,
      sku: 'S-1',
      url: 'https://example.test/p/7',
      title: 'Caja 50 carpules 1,8 ml',
      brand: 'Marca Ejemplo A',
      description: '<p>x</p>',
      price: '12990',
      currency: 'CLP',
      priceIncludesTax: true,
      stock: 4,
      shipping: 'Gratis',
      gtin: '7800000000016',
      manufacturerCode: 'EJ-1',
    };
    expect(mapFileItem(raw)).toEqual({
      externalId: '7',
      sku: 'S-1',
      url: 'https://example.test/p/7',
      title: 'Caja 50 carpules 1,8 ml',
      brand: 'Marca Ejemplo A',
      price: '12990',
      currency: 'CLP',
      taxStatus: 'INCLUDED',
      stock: 4,
      shipping: 'Gratis',
      gtin: '7800000000016',
      manufacturerCode: 'EJ-1',
      raw,
    });
  });

  it('un impuesto no declarado queda desconocido', () => {
    expect(mapFileItem({ id: 'a' }).taxStatus).toBe('UNKNOWN');
    expect(mapFileItem({ id: 'a', priceIncludesTax: false }).taxStatus).toBe(
      'EXCLUDED',
    );
  });

  it('un elemento que no es un objeto queda sin campos (será INVALID)', () => {
    expect(mapFileItem('basura')).toMatchObject({
      externalId: null,
      title: null,
      raw: 'basura',
    });
  });
});
