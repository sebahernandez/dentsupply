import { describe, expect, it } from 'vitest';
import { normalizeSiteUrl } from './public-url.js';

const DOMAIN = 'tienda.example.cl';

describe('normalizeSiteUrl (mismo dominio, solo https)', () => {
  it.each([
    ['https://tienda.example.cl/p/1', 'https://tienda.example.cl/p/1'],
    ['  https://TIENDA.example.cl/p/1  ', 'https://tienda.example.cl/p/1'],
    [
      'https://tienda.example.cl/p/1#opiniones',
      'https://tienda.example.cl/p/1',
    ],
    ['https://tienda.example.cl:443/p/1', 'https://tienda.example.cl/p/1'],
    [
      'https://tienda.example.cl/p?id=3&x=1',
      'https://tienda.example.cl/p?id=3&x=1',
    ],
    ['https://tienda.example.cl', 'https://tienda.example.cl/'],
  ])('acepta %s', (input, expected) => {
    expect(normalizeSiteUrl(input, DOMAIN)).toBe(expected);
  });

  it.each([
    ['otro dominio', 'https://otro.example.cl/p/1'],
    ['subdominio', 'https://www.tienda.example.cl/p/1'],
    ['dominio padre', 'https://example.cl/p/1'],
    ['sufijo engañoso', 'https://tienda.example.cl.evil.test/p/1'],
    ['prefijo engañoso', 'https://evil-tienda.example.cl/p/1'],
    ['http', 'http://tienda.example.cl/p/1'],
    ['puerto', 'https://tienda.example.cl:8443/p/1'],
    ['credenciales', 'https://user:pw@tienda.example.cl/p/1'],
    ['IP privada', 'https://10.0.0.5/p/1'],
    ['loopback', 'https://127.0.0.1/p/1'],
    ['esquema file', 'file:///etc/passwd'],
    ['javascript', 'javascript:alert(1)'],
    ['vacía', '   '],
    ['basura', 'no es una url'],
    ['demasiado larga', `https://tienda.example.cl/${'a'.repeat(2001)}`],
  ])('rechaza %s', (_name, input) => {
    expect(normalizeSiteUrl(input, DOMAIN)).toBeNull();
  });

  it('resuelve una URL relativa contra su página y la acota al dominio', () => {
    const base = 'https://tienda.example.cl/catalogo/';
    expect(normalizeSiteUrl('../p/2', DOMAIN, base)).toBe(
      'https://tienda.example.cl/p/2',
    );
    expect(normalizeSiteUrl('//otro.example.cl/p/2', DOMAIN, base)).toBeNull();
  });

  it('un dominio internacional se compara en punycode', () => {
    expect(
      normalizeSiteUrl('https://bücher.example/p', 'xn--bcher-kva.example'),
    ).toBe('https://xn--bcher-kva.example/p');
  });
});
