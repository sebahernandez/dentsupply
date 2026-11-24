import { describe, expect, it } from 'vitest';
import { serializeRequest } from './request-log.js';

describe('serializeRequest', () => {
  it('drops the query string and the parsed query object', () => {
    const logged = serializeRequest({
      id: 'r1',
      method: 'GET',
      url: '/auth/oauth/callback/google?code=SECRET-CODE&state=SECRET-STATE',
      query: { code: 'SECRET-CODE', state: 'SECRET-STATE' },
    });

    expect(logged.url).toBe('/auth/oauth/callback/google');
    expect(logged).not.toHaveProperty('query');
    expect(JSON.stringify(logged)).not.toContain('SECRET');
    expect(logged).toMatchObject({ id: 'r1', method: 'GET' });
  });

  it('keeps urls without a query string untouched', () => {
    expect(serializeRequest({ url: '/health' }).url).toBe('/health');
  });

  it('no registra la IP del cliente ni las cabeceras que la reenvían', () => {
    const logged = serializeRequest({
      id: 'r2',
      url: '/search',
      remoteAddress: '203.0.113.9',
      remotePort: 4444,
      headers: {
        'x-forwarded-for': '203.0.113.9',
        'X-Real-IP': '203.0.113.9',
        forwarded: 'for=203.0.113.9',
        'user-agent': 'test',
      },
    });
    expect(JSON.stringify(logged)).not.toContain('203.0.113.9');
    expect(logged).not.toHaveProperty('remoteAddress');
    expect(logged.headers).toEqual({ 'user-agent': 'test' });
  });
});
