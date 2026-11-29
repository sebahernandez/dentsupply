import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiError,
  NETWORK_ERROR,
  SESSION_EXPIRED_EVENT,
  apiRequest,
} from './client';

function mockFetch(response: Response | Error) {
  const fetchMock = vi.fn(async () => {
    if (response instanceof Error) throw response;
    return response;
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => vi.unstubAllGlobals());

describe('apiRequest', () => {
  it('sends JSON to the same-origin proxy and parses the answer', async () => {
    const fetchMock = mockFetch(Response.json({ ok: true }));
    await expect(
      apiRequest('/auth/login', { method: 'POST', body: { a: 1 } }),
    ).resolves.toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/auth/login',
      expect.objectContaining({
        method: 'POST',
        credentials: 'same-origin',
        body: '{"a":1}',
      }),
    );
  });

  it('sends a FormData body untouched, without a JSON content type', async () => {
    const fetchMock = mockFetch(Response.json({ ok: true }));
    const body = new FormData();
    body.append('file', new File(['a'], 'lista.csv', { type: 'text/csv' }));
    await apiRequest('/lists', { method: 'POST', body });
    const init = (
      fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    )[1];
    expect(init.body).toBe(body);
    expect(init.headers).toBeUndefined();
  });

  it('returns undefined for 204 answers', async () => {
    mockFetch(new Response(null, { status: 204 }));
    await expect(apiRequest('/me/google', { method: 'DELETE' })).resolves.toBe(
      undefined,
    );
  });

  it('turns validation answers into field errors', async () => {
    mockFetch(
      Response.json(
        {
          statusCode: 400,
          code: 'VALIDATION_FAILED',
          message: 'x',
          fields: { email: [{ rule: 'invalid', message: 'Email inválido' }] },
        },
        { status: 400 },
      ),
    );
    const error = await apiRequest('/auth/register', {
      method: 'POST',
      body: {},
    }).catch((failure: unknown) => failure);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 400,
      code: 'VALIDATION_FAILED',
      fields: { email: ['Email inválido'] },
    });
  });

  it('derives a code when the API sends none and reports network failures', async () => {
    mockFetch(new Response('{}', { status: 404 }));
    await expect(apiRequest('/clinics/x')).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });
    mockFetch(new TypeError('Failed to fetch'));
    await expect(apiRequest('/me')).rejects.toMatchObject({
      code: NETWORK_ERROR,
    });
  });

  it('announces an ended session on 401, except for login and /me', async () => {
    const listener = vi.fn();
    window.addEventListener(SESSION_EXPIRED_EVENT, listener);
    mockFetch(Response.json({}, { status: 401 }));
    await apiRequest('/clinics').catch(() => undefined);
    expect(listener).toHaveBeenCalledTimes(1);
    await apiRequest('/auth/login', { method: 'POST' }).catch(() => undefined);
    await apiRequest('/me').catch(() => undefined);
    expect(listener).toHaveBeenCalledTimes(1);
    window.removeEventListener(SESSION_EXPIRED_EVENT, listener);
  });
});
