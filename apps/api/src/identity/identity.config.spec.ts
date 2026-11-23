import { describe, expect, it } from 'vitest';
import { loadIdentityConfig, resolveSecureCookies } from './identity.config.js';

const SECRET = 'x'.repeat(40);

describe('resolveSecureCookies', () => {
  it('relaxes Secure only for development/test over http://localhost', () => {
    expect(resolveSecureCookies('development', 'http://localhost:3001')).toBe(
      false,
    );
    expect(resolveSecureCookies('test', 'http://127.0.0.1:3001')).toBe(false);
  });

  it('keeps Secure everywhere else', () => {
    expect(resolveSecureCookies('production', 'http://localhost:3001')).toBe(
      true,
    );
    expect(
      resolveSecureCookies('production', 'https://api.dentsupply.cl'),
    ).toBe(true);
    expect(resolveSecureCookies('development', 'https://localhost:3001')).toBe(
      true,
    );
    expect(
      resolveSecureCookies('development', 'http://staging.dentsupply.cl'),
    ).toBe(true);
    expect(resolveSecureCookies(undefined, 'http://localhost:3001')).toBe(true);
    expect(resolveSecureCookies('staging', 'http://localhost:3001')).toBe(true);
  });
});

describe('loadIdentityConfig', () => {
  it('requires a long enough secret and never defaults it', () => {
    expect(() => loadIdentityConfig({ NODE_ENV: 'development' })).toThrow(
      'BETTER_AUTH_SECRET is not set',
    );
    expect(() =>
      loadIdentityConfig({
        NODE_ENV: 'development',
        BETTER_AUTH_SECRET: 'short',
      }),
    ).toThrow('at least 32');
  });

  it('uses local defaults outside production only', () => {
    const dev = loadIdentityConfig({
      NODE_ENV: 'development',
      BETTER_AUTH_SECRET: SECRET,
    });
    expect(dev).toMatchObject({
      authUrl: 'http://localhost:3001',
      webOrigin: 'http://localhost:3000',
      secureCookies: false,
      smtp: { host: '127.0.0.1', port: 1025 },
    });
    expect(dev.google).toBeUndefined();

    expect(() =>
      loadIdentityConfig({
        NODE_ENV: 'production',
        BETTER_AUTH_SECRET: SECRET,
      }),
    ).toThrow('BETTER_AUTH_URL is not set');
  });

  it('enables Google only when both credentials are set', () => {
    const base = { NODE_ENV: 'test', BETTER_AUTH_SECRET: SECRET };
    expect(
      loadIdentityConfig({ ...base, GOOGLE_CLIENT_ID: 'id' }).google,
    ).toBeUndefined();
    const config = loadIdentityConfig({
      ...base,
      GOOGLE_CLIENT_ID: 'id',
      GOOGLE_CLIENT_SECRET: 'secret',
    });
    expect(config.google).toEqual({
      clientId: 'id',
      clientSecret: 'secret',
      discoveryUrl:
        'https://accounts.google.com/.well-known/openid-configuration',
    });
  });

  it('normalizes origins and rejects non-http ones', () => {
    const config = loadIdentityConfig({
      NODE_ENV: 'test',
      BETTER_AUTH_SECRET: SECRET,
      WEB_ORIGIN: 'http://localhost:3000/some/path',
    });
    expect(config.webOrigin).toBe('http://localhost:3000');
    expect(() =>
      loadIdentityConfig({
        NODE_ENV: 'test',
        BETTER_AUTH_SECRET: SECRET,
        WEB_ORIGIN: 'ftp://example.test',
      }),
    ).toThrow('http(s)');
  });
});
