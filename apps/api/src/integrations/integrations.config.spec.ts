import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadIntegrationsConfig } from './integrations.config.js';

const identity = {
  authUrl: 'http://localhost:3001',
  webOrigin: 'http://localhost:3000',
};
const key = () => randomBytes(32).toString('base64');

describe('loadIntegrationsConfig', () => {
  it('exige la clave de cifrado: no hay valor por defecto', () => {
    expect(() => loadIntegrationsConfig({}, identity)).toThrow('KEY_MISSING');
    expect(() =>
      loadIntegrationsConfig({ CREDENTIALS_ENCRYPTION_KEY: 'corta' }, identity),
    ).toThrow('KEY_INVALID');
    expect(() =>
      loadIntegrationsConfig(
        { CREDENTIALS_ENCRYPTION_KEY: randomBytes(16).toString('base64') },
        identity,
      ),
    ).toThrow('KEY_INVALID');
  });

  it('API_PUBLIC_URL usa BETTER_AUTH_URL por defecto y quita la barra final', () => {
    const env = { CREDENTIALS_ENCRYPTION_KEY: key() };
    expect(loadIntegrationsConfig(env, identity).apiPublicUrl).toBe(
      'http://localhost:3001',
    );
    expect(
      loadIntegrationsConfig(
        { ...env, API_PUBLIC_URL: 'https://tienda.example.cl/api/' },
        identity,
      ).apiPublicUrl,
    ).toBe('https://tienda.example.cl/api');
  });

  it('en producción exige https y una URL válida', () => {
    const env = { CREDENTIALS_ENCRYPTION_KEY: key(), NODE_ENV: 'production' };
    expect(() =>
      loadIntegrationsConfig(
        { ...env, API_PUBLIC_URL: 'http://tienda.example.cl' },
        identity,
      ),
    ).toThrow('https');
    expect(() =>
      loadIntegrationsConfig({ ...env, API_PUBLIC_URL: 'no es url' }, identity),
    ).toThrow('valid URL');
    expect(
      loadIntegrationsConfig(
        { ...env, API_PUBLIC_URL: 'https://tienda.example.cl/api' },
        identity,
      ).apiPublicUrl,
    ).toBe('https://tienda.example.cl/api');
  });
});
