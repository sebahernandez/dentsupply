import { describe, expect, it } from 'vitest';
import { SyncError } from '@dentsupply/catalog';
import type { EgressRequest, EgressResponse } from '@dentsupply/egress';
import { modifiedAfterParam } from './connector.js';
import { WooRestClient, basicAuthHeader } from './rest-client.js';

const KEYS = { consumerKey: 'ck_abc', consumerSecret: 'cs_def' };

function response(
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
  retryAfterMs: number | null = null,
): EgressResponse {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    status,
    headers,
    body: Buffer.from(text),
    url: 'https://tienda.cl/',
    redirects: [],
    retryAfterMs,
    truncated: false,
    text: () => text,
  };
}

function client(answer: (req: EgressRequest) => EgressResponse) {
  const calls: EgressRequest[] = [];
  const egress = {
    request: (req: EgressRequest) => {
      calls.push(req);
      return Promise.resolve(answer(req));
    },
  };
  return { calls, rest: new WooRestClient(egress, 'https://tienda.cl', KEYS) };
}

const collect = async (it: AsyncIterable<unknown[]>) => {
  const pages: unknown[][] = [];
  for await (const page of it) pages.push(page);
  return pages;
};

describe('basicAuthHeader', () => {
  it('es HTTP Basic con clave y secreto', () => {
    expect(basicAuthHeader(KEYS)).toBe(
      `Basic ${Buffer.from('ck_abc:cs_def').toString('base64')}`,
    );
  });
});

describe('modifiedAfterParam', () => {
  it('es el inicio de la última corrida menos 2 minutos, en GMT sin zona', () => {
    expect(modifiedAfterParam(new Date('2026-11-25T13:30:45.678Z'))).toBe(
      '2026-11-25T13:28:45',
    );
    expect(modifiedAfterParam(new Date('2026-11-25T00:01:00Z'))).toBe(
      '2026-11-24T23:59:00',
    );
  });
});

describe('WooRestClient', () => {
  it('llama solo al origen registrado, con Basic y sin claves en la URL', async () => {
    const { rest, calls } = client(() => response(200, []));
    await rest.get('/products', { per_page: 1 });
    expect(calls[0]?.url).toBe(
      'https://tienda.cl/wp-json/wc/v3/products?per_page=1',
    );
    expect(calls[0]?.headers?.authorization).toBe(basicAuthHeader(KEYS));
    expect(calls[0]?.url).not.toContain('ck_abc');
    expect(calls[0]?.url).not.toContain('cs_def');
  });

  it.each([
    [401, 'PERMANENT', 'AUTH_REJECTED'],
    [403, 'PERMANENT', 'AUTH_REJECTED'],
    [404, 'PERMANENT', 'STORE_GONE'],
    [429, 'TRANSIENT', null],
    [500, 'TRANSIENT', null],
    [503, 'TRANSIENT', null],
  ])('el estado %i se clasifica como %s', async (status, kind, reason) => {
    const { rest } = client(() => response(status, {}, {}, 5000));
    const error = await rest.get('/products').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SyncError);
    expect(error).toMatchObject({ kind, reason, httpStatus: status });
    if (status === 429 || status === 503) {
      expect(error).toMatchObject({ retryAfterMs: 5000 });
    }
  });

  it('pagina con X-WP-TotalPages y se detiene en la última página', async () => {
    const { rest, calls } = client((req) => {
      const page = Number(new URL(req.url).searchParams.get('page'));
      return response(
        200,
        Array.from({ length: page === 3 ? 7 : 100 }, (_, i) => ({ i })),
        { 'x-wp-totalpages': '3' },
      );
    });
    const pages = await collect(rest.pages('/products'));
    expect(pages.map((p) => p.length)).toEqual([100, 100, 7]);
    expect(calls).toHaveLength(3);
    expect(new URL(calls[0]!.url).searchParams.get('per_page')).toBe('100');
  });

  it('sin la cabecera se detiene en la primera página corta', async () => {
    const { rest, calls } = client((req) => {
      const page = Number(new URL(req.url).searchParams.get('page'));
      return response(200, page === 1 ? Array(100).fill({}) : [{}]);
    });
    expect(await collect(rest.pages('/products'))).toHaveLength(2);
    expect(calls).toHaveLength(2);
  });

  it('una tienda sin productos no entrega páginas', async () => {
    const { rest } = client(() =>
      response(200, [], { 'x-wp-totalpages': '1' }),
    );
    expect(await collect(rest.pages('/products'))).toEqual([]);
  });

  it('una respuesta que no es una lista es una falla transitoria', async () => {
    const { rest } = client(() => response(200, '<html>mantenimiento</html>'));
    await expect(collect(rest.pages('/products'))).rejects.toMatchObject({
      code: 'WOOCOMMERCE_BAD_RESPONSE',
      kind: 'TRANSIENT',
    });
  });

  describe('currency', () => {
    it('lee la moneda de los ajustes generales', async () => {
      const { rest, calls } = client(() =>
        response(200, { id: 'woocommerce_currency', value: 'clp' }),
      );
      expect(await rest.currency()).toBe('CLP');
      expect(calls).toHaveLength(1);
    });

    it('cae al estado del sistema si la ruta de ajustes no existe', async () => {
      const { rest, calls } = client((req) =>
        req.url.includes('/settings/')
          ? response(404, {})
          : response(200, { settings: { currency: 'USD' } }),
      );
      expect(await rest.currency()).toBe('USD');
      expect(calls).toHaveLength(2);
    });

    it('sin moneda es una falla transitoria (nunca se asume una)', async () => {
      const { rest } = client(() => response(404, {}));
      await expect(rest.currency()).rejects.toMatchObject({
        code: 'WOOCOMMERCE_CURRENCY_UNAVAILABLE',
        kind: 'TRANSIENT',
      });
    });

    it('un 401 no se esconde detrás de la moneda', async () => {
      const { rest } = client(() => response(401, {}));
      await expect(rest.currency()).rejects.toMatchObject({
        reason: 'AUTH_REJECTED',
      });
    });
  });
});
