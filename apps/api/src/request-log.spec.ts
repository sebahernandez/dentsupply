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
});
