import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// `server-only` throws outside the Next.js server bundle.
vi.mock('server-only', () => ({}));

import { proxyToApi } from './proxy';

describe('proxyToApi: dirección del cliente', () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('API_URL', 'http://api.test:3001');
    vi.stubEnv('TRUSTED_PROXY_HOPS', '1');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  const sentHeaders = (): Headers =>
    (fetchMock.mock.calls[0]?.[1] as { headers: Headers }).headers;

  it('el X-Forwarded-For que envía el cliente se reemplaza por la IP real', async () => {
    await proxyToApi(
      new Request('http://localhost:3000/api/search', {
        method: 'POST',
        headers: {
          'x-forwarded-for': '9.9.9.9, 203.0.113.9',
          'x-real-ip': '9.9.9.9',
          cookie: 'dentsupply.visitor=abc',
          origin: 'http://localhost:3000',
        },
        body: '{}',
      }),
      ['search'],
    );
    const headers = sentHeaders();
    expect(headers.get('x-forwarded-for')).toBe('203.0.113.9');
    expect(headers.has('x-real-ip')).toBe(false);
    expect(headers.get('cookie')).toBe('dentsupply.visitor=abc');
    expect(headers.get('origin')).toBe('http://localhost:3000');
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      'http://api.test:3001/search',
    );
  });

  it('un cliente que falsifica la cabecera sin proxy delante no consigue otra IP', async () => {
    vi.stubEnv('TRUSTED_PROXY_HOPS', '2');
    await proxyToApi(
      new Request('http://localhost:3000/api/search', {
        method: 'POST',
        headers: { 'x-forwarded-for': '9.9.9.9' },
        body: '{}',
      }),
      ['search'],
    );
    // Shorter than the two trusted hops: nothing usable, nothing forwarded.
    expect(sentHeaders().has('x-forwarded-for')).toBe(false);
  });

  it('las respuestas con Set-Cookie (la cookie de visitante) se devuelven completas', async () => {
    const upstream = new Response('{}', { status: 200 });
    upstream.headers.append('set-cookie', 'dentsupply.visitor=v; HttpOnly');
    upstream.headers.append('set-cookie', 'other=1; Path=/');
    fetchMock.mockResolvedValue(upstream);
    const res = await proxyToApi(
      new Request('http://localhost:3000/api/search', { method: 'GET' }),
      ['search', 'quota'],
    );
    expect(res.headers.getSetCookie()).toEqual([
      'dentsupply.visitor=v; HttpOnly',
      'other=1; Path=/',
    ]);
  });
});
