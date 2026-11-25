import { describe, expect, it } from 'vitest';
import {
  safeEqual,
  signOAuthCallback,
  signWebhookBody,
  verifyOAuthCallbackHmac,
  verifyWebhookHmac,
} from './hmac.js';

const SECRET = 'cliente-secreto-de-prueba';

describe('verifyOAuthCallbackHmac', () => {
  const base = {
    code: 'abc123',
    shop: 'tienda.myshopify.com',
    state: 'estado',
    timestamp: '1700000000',
  };

  it('acepta una firma válida sin importar el orden de los parámetros', () => {
    const hmac = signOAuthCallback(base, SECRET);
    expect(verifyOAuthCallbackHmac({ ...base, hmac }, SECRET)).toBe(true);
    const reordered = {
      timestamp: base.timestamp,
      hmac,
      shop: base.shop,
      state: base.state,
      code: base.code,
    };
    expect(verifyOAuthCallbackHmac(reordered, SECRET)).toBe(true);
  });

  it.each([
    ['sin firma', { ...base }],
    ['firma vacía', { ...base, hmac: '' }],
    ['firma incorrecta', { ...base, hmac: 'f'.repeat(64) }],
    ['firma más corta', { ...base, hmac: 'abc' }],
  ])('rechaza: %s', (_name, query) => {
    expect(verifyOAuthCallbackHmac(query, SECRET)).toBe(false);
  });

  it('rechaza si un parámetro firmado fue alterado o se agregó otro', () => {
    const hmac = signOAuthCallback(base, SECRET);
    expect(
      verifyOAuthCallbackHmac(
        { ...base, shop: 'otra.myshopify.com', hmac },
        SECRET,
      ),
    ).toBe(false);
    expect(verifyOAuthCallbackHmac({ ...base, extra: '1', hmac }, SECRET)).toBe(
      false,
    );
  });

  it('rechaza un parámetro repetido (arreglo) y otro secreto', () => {
    const hmac = signOAuthCallback(base, SECRET);
    expect(
      verifyOAuthCallbackHmac({ ...base, code: ['a', 'b'], hmac }, SECRET),
    ).toBe(false);
    expect(verifyOAuthCallbackHmac({ ...base, hmac }, 'otro-secreto')).toBe(
      false,
    );
  });
});

describe('verifyWebhookHmac', () => {
  const body = Buffer.from('{"id":1,"title":"Resina"}');

  it('acepta la firma del cuerpo crudo', () => {
    expect(verifyWebhookHmac(body, signWebhookBody(body, SECRET), SECRET)).toBe(
      true,
    );
  });

  it('rechaza sin cabecera, con firma incorrecta, con otro secreto o con cuerpo alterado', () => {
    const header = signWebhookBody(body, SECRET);
    expect(verifyWebhookHmac(body, undefined, SECRET)).toBe(false);
    expect(verifyWebhookHmac(body, '', SECRET)).toBe(false);
    expect(verifyWebhookHmac(body, 'AAAA', SECRET)).toBe(false);
    expect(verifyWebhookHmac(body, header, 'otro')).toBe(false);
    expect(verifyWebhookHmac(Buffer.from('{"id":2}'), header, SECRET)).toBe(
      false,
    );
    // El JSON re-serializado ya no coincide con el cuerpo crudo firmado.
    expect(
      verifyWebhookHmac(
        Buffer.from('{"id": 1, "title": "Resina"}'),
        header,
        SECRET,
      ),
    ).toBe(false);
  });
});

describe('safeEqual', () => {
  it('compara en tiempo constante y rechaza largos distintos', () => {
    expect(safeEqual('abc', 'abc')).toBe(true);
    expect(safeEqual('abc', 'abd')).toBe(false);
    expect(safeEqual('abc', 'abcd')).toBe(false);
  });
});
