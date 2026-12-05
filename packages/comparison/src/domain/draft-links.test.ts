import { describe, expect, it } from 'vitest';
import { MAX_LINK_LENGTH, buildDraftChannel } from './draft-links.js';

const ch = (
  kind: 'WHATSAPP' | 'EMAIL' | 'PHONE' | 'PRODUCT_PAGE',
  value: string,
) => ({
  id: `id-${kind}`,
  kind,
  value,
});

describe('HU-049 enlaces del borrador', () => {
  it('WhatsApp: wa.me con el número en dígitos y el cuerpo como texto', () => {
    const link = buildDraftChannel(
      ch('WHATSAPP', '+56 9 1234 5678'),
      'Asunto',
      'Hola\nmundo',
    );
    expect(link?.href).toBe('https://wa.me/56912345678?text=Hola%0Amundo');
    expect(link?.hrefWithoutText).toBe('https://wa.me/56912345678');
    expect(link?.carriesText).toBe(true);
  });

  it('correo: mailto con dirección, asunto y cuerpo con saltos de línea de correo', () => {
    const link = buildDraftChannel(
      ch('EMAIL', 'Ventas@Alfa.test'),
      'Solicitud de cotización',
      'a\nb',
    );
    expect(link?.href).toBe(
      'mailto:ventas@alfa.test?subject=Solicitud%20de%20cotizaci%C3%B3n&body=a%0D%0Ab',
    );
  });

  it('teléfono y página no llevan texto y no inventan WhatsApp ni correo', () => {
    const phone = buildDraftChannel(ch('PHONE', '+56 2 2345 6789'), 's', 'b');
    const page = buildDraftChannel(
      ch('PRODUCT_PAGE', 'https://alfa.test/p'),
      's',
      'b',
    );
    expect(phone).toMatchObject({
      href: null,
      hrefWithoutText: 'tel:+56223456789',
      carriesText: false,
    });
    expect(page).toMatchObject({
      href: null,
      hrefWithoutText: 'https://alfa.test/p',
      carriesText: false,
    });
  });

  it('marca como demasiado largo un enlace de más de 2.000 caracteres', () => {
    expect(
      buildDraftChannel(ch('WHATSAPP', '56912345678'), 's', 'x'.repeat(200))
        ?.tooLong,
    ).toBe(false);
    const long = buildDraftChannel(
      ch('WHATSAPP', '56912345678'),
      's',
      'x'.repeat(MAX_LINK_LENGTH),
    );
    expect(long?.tooLong).toBe(true);
    expect(long?.hrefWithoutText.length).toBeLessThan(40);
  });

  it.each([
    ['EMAIL', 'javascript:alert(1)'],
    ['WHATSAPP', 'data:text/html,x'],
    ['PRODUCT_PAGE', 'http://inseguro.test'],
    ['PHONE', 'no es un teléfono'],
  ] as const)('un %s inválido (%s) nunca produce un enlace', (kind, value) => {
    expect(buildDraftChannel(ch(kind, value), 's', 'b')).toBeNull();
  });
});
