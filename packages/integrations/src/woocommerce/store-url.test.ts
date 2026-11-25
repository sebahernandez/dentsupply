import { describe, expect, it } from 'vitest';
import { parseStoreUrl } from './store-url.js';

describe('parseStoreUrl', () => {
  it.each([
    ['https://tienda.cl', 'https://tienda.cl'],
    ['https://Tienda.CL/', 'https://tienda.cl'],
    ['  https://tienda.cl:443  ', 'https://tienda.cl'],
    ['https://www.tienda-dental.cl', 'https://www.tienda-dental.cl'],
    ['https://tiénda.cl', 'https://xn--tinda-csa.cl'],
  ])('«%s» se normaliza a %s', (input, origin) => {
    expect(parseStoreUrl(input)?.origin).toBe(origin);
  });

  it.each([
    ['http://tienda.cl'],
    ['tienda.cl'],
    ['ftp://tienda.cl'],
    ['https://tienda.cl:8443'],
    ['https://tienda.cl/tienda'],
    ['https://tienda.cl/?a=1'],
    ['https://tienda.cl/#x'],
    ['https://usuario:clave@tienda.cl'],
    ['https://10.0.0.5'],
    ['https://127.0.0.1'],
    ['https://[::1]'],
    ['https://localhost'],
    ['https://169.254.169.254'],
    [''],
    ['   '],
    [`https://${'a'.repeat(300)}.cl`],
  ])('«%s» se rechaza', (input) => {
    expect(parseStoreUrl(input)).toBeNull();
  });

  it('rechaza lo que no es texto', () => {
    expect(parseStoreUrl(undefined)).toBeNull();
    expect(parseStoreUrl(42)).toBeNull();
    expect(parseStoreUrl({})).toBeNull();
  });
});
