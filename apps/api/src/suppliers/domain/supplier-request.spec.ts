import { describe, expect, it } from 'vitest';
import { normalizeHttpsUrl, normalizePhone } from './supplier-request.js';

describe('normalizeHttpsUrl', () => {
  it('acepta https y normaliza', () => {
    expect(normalizeHttpsUrl(' https://Tienda.example.cl ')).toBe(
      'https://tienda.example.cl/',
    );
  });
  it('rechaza http, otros esquemas, credenciales y hosts sin dominio', () => {
    expect(normalizeHttpsUrl('http://tienda.example.cl')).toBeNull();
    expect(normalizeHttpsUrl('ftp://tienda.example.cl')).toBeNull();
    expect(normalizeHttpsUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeHttpsUrl('https://user:pw@tienda.example.cl')).toBeNull();
    expect(normalizeHttpsUrl('https://localhost')).toBeNull();
    expect(normalizeHttpsUrl('tienda.example.cl')).toBeNull();
  });
});

describe('normalizePhone', () => {
  it('acepta formatos comunes', () => {
    expect(normalizePhone('+56 9 1234 5678')).toBe('+56 9 1234 5678');
    expect(normalizePhone('(2) 2345-6789')).toBe('(2) 2345-6789');
  });
  it('rechaza letras y largos imposibles', () => {
    expect(normalizePhone('llámame')).toBeNull();
    expect(normalizePhone('123')).toBeNull();
    expect(normalizePhone('1'.repeat(16))).toBeNull();
  });
});
