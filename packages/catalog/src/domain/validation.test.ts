import { describe, expect, it } from 'vitest';
import type { FeedItem } from './types.js';
import { validateItem } from './validation.js';

const valid: FeedItem = {
  externalId: 'abc',
  sku: null,
  url: 'https://example.test/p/abc',
  title: 'Producto',
  brand: null,
  price: null,
  currency: null,
  taxStatus: 'UNKNOWN',
  stock: null,
  shipping: null,
  raw: {},
};

describe('Publicación inválida', () => {
  it('una publicación completa es válida', () => {
    expect(validateItem(valid)).toEqual([]);
  });

  it.each([
    ['sin título', { title: null }, ['MISSING_TITLE']],
    ['título en blanco', { title: '   ' }, ['MISSING_TITLE']],
    [
      'sin identificador externo',
      { externalId: null },
      ['MISSING_EXTERNAL_ID'],
    ],
    ['identificador en blanco', { externalId: ' ' }, ['MISSING_EXTERNAL_ID']],
    ['URL http', { url: 'http://example.test/p' }, ['URL_NOT_HTTPS']],
    ['URL ftp', { url: 'ftp://example.test/p' }, ['URL_NOT_HTTPS']],
    ['URL javascript', { url: 'javascript:alert(1)' }, ['URL_NOT_HTTPS']],
    ['URL sin esquema', { url: 'example.test/p' }, ['URL_NOT_HTTPS']],
    ['URL ausente', { url: null }, ['URL_NOT_HTTPS']],
    [
      'todo ausente',
      { title: null, externalId: null, url: null },
      ['MISSING_TITLE', 'MISSING_EXTERNAL_ID', 'URL_NOT_HTTPS'],
    ],
  ])('%s', (_name, change, reasons) => {
    expect(validateItem({ ...valid, ...change })).toEqual(reasons);
  });
});
