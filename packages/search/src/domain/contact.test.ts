import { describe, expect, it } from 'vitest';
import {
  contactMessage,
  normalizeContactValue,
  productPageLink,
  toContactLink,
} from './contact.js';

describe('normalizeContactValue', () => {
  it('WhatsApp: acepta números y enlaces wa.me / api.whatsapp.com por https', () => {
    expect(normalizeContactValue('WHATSAPP', '+56 9 1234 5678')).toBe(
      '56912345678',
    );
    expect(normalizeContactValue('WHATSAPP', 'https://wa.me/56912345678')).toBe(
      '56912345678',
    );
    expect(
      normalizeContactValue(
        'WHATSAPP',
        'https://api.whatsapp.com/send?phone=56912345678&text=hola',
      ),
    ).toBe('56912345678');
  });

  it.each([
    ['WHATSAPP', 'http://wa.me/56912345678'],
    ['WHATSAPP', 'https://evil.example/wa.me/56912345678'],
    ['WHATSAPP', 'https://wa.me.evil.example/56912345678'],
    ['WHATSAPP', 'javascript:alert(1)'],
    ['WHATSAPP', 'abc'],
    ['PHONE', 'tel:javascript'],
    ['PHONE', '12'],
    ['EMAIL', 'no-es-un-correo'],
    ['EMAIL', 'a@b'],
    ['EMAIL', 'a b@c.cl'],
    ['PRODUCT_PAGE', 'http://tienda.example.test/p/1'],
    ['PRODUCT_PAGE', 'javascript:alert(1)'],
    ['PRODUCT_PAGE', 'data:text/html;base64,AAAA'],
    ['PRODUCT_PAGE', 'ftp://tienda.example.test/p/1'],
    ['PRODUCT_PAGE', 'https://user:pass@tienda.example.test/p/1'],
    ['PRODUCT_PAGE', '//tienda.example.test/p/1'],
    ['PRODUCT_PAGE', ''],
  ] as const)('rechaza %s %j', (kind, value) => {
    expect(normalizeContactValue(kind, value)).toBeNull();
  });

  it('teléfono y correo se normalizan', () => {
    expect(normalizeContactValue('PHONE', 'tel:+56 2 2345 6789')).toBe(
      '+56223456789',
    );
    expect(normalizeContactValue('PHONE', '(02) 2345-6789')).toBe('0223456789');
    expect(normalizeContactValue('EMAIL', ' mailto:Ventas@Ejemplo.CL ')).toBe(
      'ventas@ejemplo.cl',
    );
  });
});

describe('toContactLink', () => {
  const message = 'Hola, me interesa X (código Y).';

  it('construye enlaces https, mailto y tel, con el mensaje solo en los que lo admiten', () => {
    const wa = toContactLink('WHATSAPP', '56912345678', message);
    expect(wa?.href).toBe(
      `https://wa.me/56912345678?text=${encodeURIComponent(message)}`,
    );
    const mail = toContactLink('EMAIL', 'ventas@ejemplo.cl', message);
    expect(mail?.href.startsWith('mailto:ventas@ejemplo.cl?subject=')).toBe(
      true,
    );
    expect(mail?.href).toContain(encodeURIComponent(message));
    expect(toContactLink('PHONE', '+56223456789', message)?.href).toBe(
      'tel:+56223456789',
    );
    expect(
      toContactLink('PRODUCT_PAGE', 'https://tienda.example.test/p/1', message)
        ?.href,
    ).toBe('https://tienda.example.test/p/1');
  });

  it('un valor guardado inseguro no produce ningún enlace', () => {
    expect(
      toContactLink('PRODUCT_PAGE', 'javascript:alert(1)', message),
    ).toBeNull();
    expect(
      toContactLink('WHATSAPP', 'https://evil.example/x', message),
    ).toBeNull();
    expect(toContactLink('EMAIL', 'x', message)).toBeNull();
  });
});

describe('productPageLink y contactMessage', () => {
  it('la página del producto es la URL https de la publicación', () => {
    expect(productPageLink('https://tienda.example.test/p/1')?.href).toBe(
      'https://tienda.example.test/p/1',
    );
    expect(productPageLink('http://tienda.example.test/p/1')).toBeNull();
    expect(productPageLink(null)).toBeNull();
  });

  it('el mensaje lleva solo el producto y su código', () => {
    expect(contactMessage('Resina X', 'ABC-1')).toContain(
      'Resina X (código ABC-1)',
    );
    expect(contactMessage('Resina X', null)).not.toContain('código');
  });
});
