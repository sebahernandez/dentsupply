import { describe, expect, it } from 'vitest';
import { loadSearchConfig } from './search.config.js';

const SECRET_A = 'a'.repeat(32);
const SECRET_B = 'b'.repeat(32);

describe('loadSearchConfig', () => {
  it('exige los dos secretos, sin valores por defecto', () => {
    expect(() => loadSearchConfig({ NODE_ENV: 'test' }, false)).toThrow(
      'VISITOR_COOKIE_SECRET is not set',
    );
    expect(() =>
      loadSearchConfig(
        { NODE_ENV: 'test', VISITOR_COOKIE_SECRET: SECRET_A },
        false,
      ),
    ).toThrow('IP_HASH_SECRET is not set');
    expect(() =>
      loadSearchConfig(
        { VISITOR_COOKIE_SECRET: 'corto', IP_HASH_SECRET: SECRET_B },
        false,
      ),
    ).toThrow('at least 32');
  });

  it('en dev/test confía solo en loopback; en producción en nadie salvo lo listado', () => {
    const base = { VISITOR_COOKIE_SECRET: SECRET_A, IP_HASH_SECRET: SECRET_B };
    const dev = loadSearchConfig({ ...base, NODE_ENV: 'test' }, false);
    expect(dev.trustedProxies.has('127.0.0.1')).toBe(true);
    expect(dev.trustedProxies.has('::1')).toBe(true);
    const prod = loadSearchConfig({ ...base, NODE_ENV: 'production' }, true);
    expect(prod.trustedProxies.has('127.0.0.1')).toBe(false);
    const listed = loadSearchConfig(
      {
        ...base,
        NODE_ENV: 'production',
        TRUSTED_PROXY_IPS: '10.0.0.5, 10.1.0.0/16',
      },
      true,
    );
    expect(listed.trustedProxies.has('10.0.0.5')).toBe(true);
    expect(listed.trustedProxies.has('10.1.9.9')).toBe(true);
    expect(listed.trustedProxies.has('127.0.0.1')).toBe(false);
    expect(listed.secureCookies).toBe(true);
  });
});
