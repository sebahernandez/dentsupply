import { describe, expect, it } from 'vitest';
import {
  buildUpstreamHeaders,
  clientIpFromForwardedFor,
  trustedProxyHops,
} from './upstream-headers';

const incoming = (init: Record<string, string>) => new Headers(init);

describe('clientIpFromForwardedFor', () => {
  it('sin proxy de confianza toma la última dirección (la que puso Next.js)', () => {
    expect(clientIpFromForwardedFor('203.0.113.9', 0)).toBe('203.0.113.9');
    expect(clientIpFromForwardedFor('1.1.1.1, 203.0.113.9', 0)).toBe(
      '203.0.113.9',
    );
  });

  it('con N proxies de confianza toma la dirección N lugares desde la derecha', () => {
    // Client-supplied "6.6.6.6" is to the left of what the proxy appended.
    expect(clientIpFromForwardedFor('6.6.6.6, 203.0.113.9', 1)).toBe(
      '203.0.113.9',
    );
    expect(clientIpFromForwardedFor('6.6.6.6, 203.0.113.9, 10.0.0.2', 2)).toBe(
      '203.0.113.9',
    );
  });

  it('una cadena más corta que los saltos, vacía o inválida no da dirección', () => {
    expect(clientIpFromForwardedFor('203.0.113.9', 2)).toBeNull();
    expect(clientIpFromForwardedFor('', 1)).toBeNull();
    expect(clientIpFromForwardedFor(null, 1)).toBeNull();
    expect(clientIpFromForwardedFor('203.0.113.9, <script>', 0)).toBeNull();
    expect(clientIpFromForwardedFor('unknown', 0)).toBeNull();
  });

  it('acepta IPv6', () => {
    expect(clientIpFromForwardedFor('2001:db8::1', 0)).toBe('2001:db8::1');
  });
});

describe('trustedProxyHops', () => {
  it('lee un entero de 0 a 10; cualquier otro valor es 0', () => {
    expect(trustedProxyHops('1')).toBe(1);
    expect(trustedProxyHops(' 2 ')).toBe(2);
    expect(trustedProxyHops(undefined)).toBe(0);
    expect(trustedProxyHops('')).toBe(0);
    expect(trustedProxyHops('-1')).toBe(0);
    expect(trustedProxyHops('abc')).toBe(0);
    expect(trustedProxyHops('99')).toBe(0);
  });
});

describe('buildUpstreamHeaders', () => {
  it('reemplaza el X-Forwarded-For del cliente por la IP real, sin agregarlo', () => {
    const out = buildUpstreamHeaders(
      incoming({ 'x-forwarded-for': '6.6.6.6, 203.0.113.9' }),
      1,
    );
    expect(out.get('x-forwarded-for')).toBe('203.0.113.9');
    expect(out.get('x-forwarded-for')).not.toContain('6.6.6.6');
  });

  it('un valor inventado por el cliente no llega a la API', () => {
    // No proxy in front and a header the client made up: the value is only the
    // one Next.js would have set; nothing is ever appended to it.
    const out = buildUpstreamHeaders(
      incoming({ 'x-forwarded-for': '203.0.113.9' }),
      0,
    );
    expect(out.get('x-forwarded-for')).toBe('203.0.113.9');
    const unusable = buildUpstreamHeaders(
      incoming({ 'x-forwarded-for': 'not an ip, <b>' }),
      0,
    );
    expect(unusable.has('x-forwarded-for')).toBe(false);
  });

  it('descarta X-Real-IP y Forwarded del cliente', () => {
    const out = buildUpstreamHeaders(
      incoming({
        'x-forwarded-for': '203.0.113.9',
        'x-real-ip': '6.6.6.6',
        forwarded: 'for=6.6.6.6',
      }),
      0,
    );
    expect(out.has('x-real-ip')).toBe(false);
    expect(out.has('forwarded')).toBe(false);
  });

  it('sin dirección utilizable no envía ninguna', () => {
    expect(buildUpstreamHeaders(incoming({}), 0).has('x-forwarded-for')).toBe(
      false,
    );
  });

  it('el resto de las cabeceras (cookie, origin) pasan sin cambios y las del salto se quitan', () => {
    const out = buildUpstreamHeaders(
      incoming({
        cookie: 'a=b; dentsupply.visitor=x.y',
        origin: 'http://localhost:3000',
        host: 'localhost:3000',
        connection: 'keep-alive',
        'content-length': '12',
        'accept-encoding': 'gzip',
        'x-forwarded-for': '203.0.113.9',
      }),
      0,
    );
    expect(out.get('cookie')).toBe('a=b; dentsupply.visitor=x.y');
    expect(out.get('origin')).toBe('http://localhost:3000');
    for (const hop of [
      'host',
      'connection',
      'content-length',
      'accept-encoding',
    ]) {
      expect(out.has(hop)).toBe(false);
    }
  });
});
