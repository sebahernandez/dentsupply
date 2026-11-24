import { describe, expect, it } from 'vitest';
import {
  TrustedProxies,
  hashIp,
  ipBucketKey,
  normalizeIp,
  resolveClientIp,
} from './client-ip.js';

const LOOPBACK = new TrustedProxies(['127.0.0.1', '::1']);
const WEB = new TrustedProxies(['10.0.0.5']);

describe('normalizeIp', () => {
  it('acepta IPv4 e IPv6 y descarta lo demás', () => {
    expect(normalizeIp('203.0.113.9')).toBe('203.0.113.9');
    expect(normalizeIp('::ffff:127.0.0.1')).toBe('127.0.0.1');
    expect(normalizeIp('[2001:DB8::1]')).toBe('2001:db8::1');
    expect(normalizeIp('fe80::1%eth0')).toBe('fe80::1');
    expect(normalizeIp('not-an-ip')).toBeNull();
    expect(normalizeIp('1.2.3.4, 5.6.7.8')).toBeNull();
    expect(normalizeIp('')).toBeNull();
    expect(normalizeIp(undefined)).toBeNull();
  });
});

describe('resolveClientIp', () => {
  it('sin proxy de confianza usa la IP del socket e ignora X-Forwarded-For', () => {
    expect(
      resolveClientIp({
        socketIp: '198.51.100.7',
        forwardedFor: '1.1.1.1',
        trusted: WEB,
      }),
    ).toBe('198.51.100.7');
    expect(
      resolveClientIp({
        socketIp: '::ffff:198.51.100.7',
        forwardedFor: '1.1.1.1, 2.2.2.2',
        trusted: LOOPBACK,
      }),
    ).toBe('198.51.100.7');
  });

  it('desde un proxy de confianza usa la dirección reenviada', () => {
    expect(
      resolveClientIp({
        socketIp: '10.0.0.5',
        forwardedFor: '203.0.113.9',
        trusted: WEB,
      }),
    ).toBe('203.0.113.9');
    expect(
      resolveClientIp({
        socketIp: '::ffff:127.0.0.1',
        forwardedFor: '203.0.113.9',
        trusted: LOOPBACK,
      }),
    ).toBe('203.0.113.9');
  });

  it('recorre la cadena desde la derecha: lo que está a la izquierda no cuenta', () => {
    expect(
      resolveClientIp({
        socketIp: '10.0.0.5',
        forwardedFor: '9.9.9.9, 203.0.113.9',
        trusted: WEB,
      }),
    ).toBe('203.0.113.9');
    expect(
      resolveClientIp({
        socketIp: '10.0.0.5',
        forwardedFor: ['9.9.9.9', '203.0.113.9, 10.0.0.5'],
        trusted: WEB,
      }),
    ).toBe('203.0.113.9');
  });

  it('una cadena mal formada se ignora entera', () => {
    expect(
      resolveClientIp({
        socketIp: '10.0.0.5',
        forwardedFor: '203.0.113.9, <script>',
        trusted: WEB,
      }),
    ).toBe('10.0.0.5');
  });

  it('sin cabecera usa el socket; sin socket usa "unknown"', () => {
    expect(
      resolveClientIp({
        socketIp: '10.0.0.5',
        forwardedFor: undefined,
        trusted: WEB,
      }),
    ).toBe('10.0.0.5');
    expect(
      resolveClientIp({
        socketIp: undefined,
        forwardedFor: '1.1.1.1',
        trusted: WEB,
      }),
    ).toBe('unknown');
  });

  it('acepta rangos CIDR de proxies', () => {
    const range = new TrustedProxies(['10.1.0.0/16']);
    expect(range.has('10.1.2.3')).toBe(true);
    expect(range.has('10.2.0.1')).toBe(false);
    expect(() => new TrustedProxies(['nope'])).toThrow();
    expect(() => new TrustedProxies(['10.0.0.0/99'])).toThrow();
  });
});

describe('ipBucketKey y hashIp', () => {
  it('IPv4 se cuenta por dirección; IPv6 por /64', () => {
    expect(ipBucketKey('203.0.113.9')).toBe('203.0.113.9');
    expect(ipBucketKey('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe(
      ipBucketKey('2001:db8:1:2::1'),
    );
    expect(ipBucketKey('2001:db8:1:3::1')).not.toBe(
      ipBucketKey('2001:db8:1:2::1'),
    );
  });

  it('el hash es un HMAC que no contiene la IP y depende del secreto', () => {
    const secret = 'unit-test-ip-secret-unit-test-ip-0000';
    const hash = hashIp(secret, '203.0.113.9');
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).not.toContain('203');
    expect(hashIp(secret, '203.0.113.9')).toBe(hash);
    expect(
      hashIp('otro-secreto-otro-secreto-otro-secret', '203.0.113.9'),
    ).not.toBe(hash);
  });
});
