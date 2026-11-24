import { describe, expect, it } from 'vitest';
import {
  InvalidSourceDomainError,
  normalizeSourceDomain,
} from './source-domain.js';

describe('Dominio de una fuente (HU-030)', () => {
  it.each([
    ['https://tienda.cl', 'tienda.cl'],
    ['https://Tienda.CL/', 'tienda.cl'],
    ['HTTPS://TIENDA.CL', 'tienda.cl'],
    ['  https://tienda.cl  ', 'tienda.cl'],
    ['https://tienda.cl:443/productos/x?y=1#z', 'tienda.cl'],
    ['https://tienda.cl:8443', 'tienda.cl'],
    ['https://tienda.cl./', 'tienda.cl'],
    ['https://www.tienda.cl', 'www.tienda.cl'],
    ['https://mi-tienda.myshopify.com/admin', 'mi-tienda.myshopify.com'],
    ['https://bücher.example', 'xn--bcher-kva.example'],
    ['https://dentálñ.example.cl', 'xn--dentl-0qa7i.example.cl'],
    ['https://XN--BCHER-KVA.example', 'xn--bcher-kva.example'],
  ])('%s -> %s', (input, expected) => {
    expect(normalizeSourceDomain(input)).toBe(expected);
  });

  it.each([
    ['http://tienda.cl', 'NOT_HTTPS'],
    ['tienda.cl', 'NOT_HTTPS'],
    ['//tienda.cl', 'NOT_HTTPS'],
    ['ftp://tienda.cl', 'NOT_HTTPS'],
    ['javascript:alert(1)', 'NOT_HTTPS'],
    ['', 'EMPTY'],
    ['   ', 'EMPTY'],
    ['https://127.0.0.1', 'IP_ADDRESS'],
    ['https://10.0.0.5/x', 'IP_ADDRESS'],
    ['https://2130706433', 'IP_ADDRESS'],
    ['https://[::1]/', 'IP_ADDRESS'],
    ['https://usuario@tienda.cl', 'CREDENTIALS'],
    ['https://usuario:clave@tienda.cl', 'CREDENTIALS'],
    ['https://localhost', 'INVALID_HOST'],
    ['https://tienda', 'INVALID_HOST'],
    ['https://', 'INVALID_HOST'],
    ['https://tienda cl.cl', 'INVALID_HOST'],
    ['https://-malo.cl', 'INVALID_HOST'],
  ])('rechaza %j (%s)', (input, code) => {
    expect(() => normalizeSourceDomain(input)).toThrow(
      expect.objectContaining({ code }),
    );
    expect(() => normalizeSourceDomain(input)).toThrow(
      InvalidSourceDomainError,
    );
  });
});
