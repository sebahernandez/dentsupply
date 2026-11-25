import { describe, expect, it } from 'vitest';
import { parseShopDomain } from './domain.js';

describe('parseShopDomain', () => {
  it.each([
    ['tienda.myshopify.com', 'tienda.myshopify.com'],
    ['Tienda-Dental.MyShopify.com', 'tienda-dental.myshopify.com'],
    ['  https://tienda.myshopify.com/  ', 'tienda.myshopify.com'],
    ['0tienda.myshopify.com', '0tienda.myshopify.com'],
  ])('acepta %s', (input, expected) => {
    expect(parseShopDomain(input)).toBe(expected);
  });

  it.each([
    'tienda.com',
    'myshopify.com',
    '.myshopify.com',
    '-tienda.myshopify.com',
    'tienda.myshopify.com.attacker.example',
    'attacker.example/tienda.myshopify.com',
    'tienda.myshopify.com:8443',
    'tienda.myshopify.com/admin',
    'http://tienda.myshopify.com',
    'user@tienda.myshopify.com',
    'tienda myshopify.com',
    'tienda_x.myshopify.com',
    'sub.tienda.myshopify.com',
    '',
    'a'.repeat(300) + '.myshopify.com',
  ])('rechaza %j', (input) => {
    expect(parseShopDomain(input)).toBeNull();
  });

  it('rechaza lo que no es texto', () => {
    expect(parseShopDomain(undefined)).toBeNull();
    expect(parseShopDomain(42)).toBeNull();
    expect(parseShopDomain(['a.myshopify.com'])).toBeNull();
  });
});
