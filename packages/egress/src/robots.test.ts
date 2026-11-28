import { describe, expect, it } from 'vitest';
import type { EgressClient, EgressRequest, EgressResponse } from './client.js';
import { EgressError } from './errors.js';
import { HostRateLimiter } from './rate-limiter.js';
import {
  ALLOW_ALL_ROBOTS,
  HttpRobotsPolicy,
  RobotsUnavailableError,
  parseRobotsRules,
} from './robots.js';

function fakeResponse(
  status: number,
  text: string,
  url = 'https://tienda.example/robots.txt',
): EgressResponse {
  const body = Buffer.from(text, 'utf8');
  return {
    status,
    headers: {},
    body,
    url,
    redirects: [],
    retryAfterMs: null,
    truncated: false,
    text: () => body.toString('utf8'),
  };
}

function stubClient(result: EgressResponse | Error) {
  const calls: EgressRequest[] = [];
  const client: EgressClient = {
    request: (req) => {
      calls.push(req);
      return result instanceof Error
        ? Promise.reject(result)
        : Promise.resolve(result);
    },
  };
  return { client, calls };
}

const PATHS = ['/products/', '/p/'];

async function decide(robots: string, paths = PATHS) {
  const { client } = stubClient(fakeResponse(200, robots));
  return new HttpRobotsPolicy(client).check({
    domain: 'tienda.example',
    productPaths: paths,
  });
}

describe('HttpRobotsPolicy', () => {
  it('permite cuando robots.txt no restringe las rutas de producto', async () => {
    const d = await decide('User-agent: *\nDisallow: /admin/\n');
    expect(d).toEqual({
      allowed: true,
      crawlDelayMs: null,
      reason: 'ALLOWED',
      blockedPaths: [],
    });
  });

  it('deniega cuando todas las rutas de producto estan bloqueadas', async () => {
    const d = await decide('User-agent: *\nDisallow: /\n');
    expect(d.allowed).toBe(false);
    expect(d.reason).toBe('DISALLOWED');
    expect(d.blockedPaths).toEqual(['/products/', '/p/']);
  });

  it('deniega si una ruta de producto esta parcialmente bloqueada', async () => {
    const d = await decide('User-agent: *\nDisallow: /p/\n');
    expect(d.allowed).toBe(false);
    expect(d.blockedPaths).toEqual(['/p/']);
  });

  it('un Allow mas especifico reabre una subruta bloqueada', async () => {
    const d = await decide(
      'User-agent: *\nDisallow: /products/\nAllow: /products/\n',
    );
    expect(d.allowed).toBe(true);
  });

  it('usa el grupo de DentSupplyBot por encima del grupo *', async () => {
    const robots =
      'User-agent: *\nDisallow: /\n\nUser-agent: DentSupplyBot\nAllow: /\n';
    expect((await decide(robots)).allowed).toBe(true);
  });

  it('usa el grupo de DentSupplyBot aunque sea mas restrictivo que *', async () => {
    const robots =
      'User-agent: *\nAllow: /\n\nUser-agent: DentSupplyBot\nDisallow: /products/\n';
    const d = await decide(robots);
    expect(d.allowed).toBe(false);
    expect(d.blockedPaths).toEqual(['/products/']);
  });

  it('ignora grupos de otros bots', async () => {
    const d = await decide('User-agent: Googlebot\nDisallow: /\n');
    expect(d.allowed).toBe(true);
  });

  it('extrae Crawl-delay del grupo * en milisegundos', async () => {
    const d = await decide('User-agent: *\nCrawl-delay: 10\n');
    expect(d.crawlDelayMs).toBe(10_000);
  });

  it('extrae Crawl-delay del grupo propio con decimales', async () => {
    const d = await decide(
      'User-agent: *\nCrawl-delay: 10\n\nUser-agent: DentSupplyBot\nCrawl-delay: 2.5\n',
    );
    expect(d.crawlDelayMs).toBe(2500);
  });

  it('sin Crawl-delay devuelve null', async () => {
    expect(
      (await decide('User-agent: *\nDisallow:\n')).crawlDelayMs,
    ).toBeNull();
  });

  it('un robots.txt vacio permite todo', async () => {
    const d = await decide('');
    expect(d).toMatchObject({ allowed: true, reason: 'ALLOWED' });
  });

  it.each([404, 401, 403, 410, 429])(
    'el estado %i significa sin robots y permite (NO_ROBOTS)',
    async (status) => {
      const { client } = stubClient(
        fakeResponse(status, 'User-agent: *\nDisallow: /\n'),
      );
      const d = await new HttpRobotsPolicy(client).check({
        domain: 'tienda.example',
        productPaths: PATHS,
      });
      expect(d).toEqual({
        allowed: true,
        crawlDelayMs: null,
        reason: 'NO_ROBOTS',
        blockedPaths: [],
      });
    },
  );

  it.each([500, 502, 503])(
    'el estado %i lanza RobotsUnavailableError transitorio',
    async (status) => {
      const { client } = stubClient(fakeResponse(status, ''));
      const err = await new HttpRobotsPolicy(client)
        .check({ domain: 'tienda.example', productPaths: PATHS })
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(RobotsUnavailableError);
      expect(err).toBeInstanceOf(Error);
      expect((err as RobotsUnavailableError).transient).toBe(true);
      expect((err as RobotsUnavailableError).status).toBe(status);
    },
  );

  it.each(['TIMEOUT', 'NETWORK', 'DNS_FAILURE'] as const)(
    'el error de transporte %s lanza RobotsUnavailableError',
    async (code) => {
      const { client } = stubClient(new EgressError(code, 'fallo'));
      const err = await new HttpRobotsPolicy(client)
        .check({ domain: 'tienda.example', productPaths: PATHS })
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(RobotsUnavailableError);
      expect((err as RobotsUnavailableError).transient).toBe(true);
      expect((err as RobotsUnavailableError).status).toBeUndefined();
    },
  );

  it('un error de politica (IP bloqueada) se propaga sin disfrazarlo de robots no disponible', async () => {
    const { client } = stubClient(
      new EgressError('BLOCKED_ADDRESS', 'privada'),
    );
    const err = await new HttpRobotsPolicy(client)
      .check({ domain: 'interno.example', productPaths: PATHS })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(EgressError);
    expect((err as EgressError).code).toBe('BLOCKED_ADDRESS');
  });

  it('un redireccion final sin resolver (3xx) cuenta como no disponible', async () => {
    const { client } = stubClient(fakeResponse(304, ''));
    await expect(
      new HttpRobotsPolicy(client).check({
        domain: 'tienda.example',
        productPaths: PATHS,
      }),
    ).rejects.toBeInstanceOf(RobotsUnavailableError);
  });

  it('pide solo GET a https://<dominio>/robots.txt con tope y truncado', async () => {
    const { client, calls } = stubClient(fakeResponse(200, ''));
    await new HttpRobotsPolicy(client, {
      maxBytes: 1024,
      minIntervalMs: 1500,
    }).check({
      domain: 'tienda.example',
      productPaths: PATHS,
    });
    expect(calls).toEqual([
      {
        url: 'https://tienda.example/robots.txt',
        method: 'GET',
        maxBytes: 1024,
        truncateAtMaxBytes: true,
        minIntervalMs: 1500,
      },
    ]);
  });

  it('por defecto limita robots.txt a 512 KiB', async () => {
    const { client, calls } = stubClient(fakeResponse(200, ''));
    await new HttpRobotsPolicy(client).check({
      domain: 'tienda.example',
      productPaths: PATHS,
    });
    expect(calls[0]?.maxBytes).toBe(512 * 1024);
    expect(calls[0]).not.toHaveProperty('minIntervalMs');
    expect(calls[0]?.method).toBe('GET');
  });

  it('acepta rutas sin barra inicial y respeta el token de UA configurado', async () => {
    const { client } = stubClient(
      fakeResponse(200, 'User-agent: OtroBot\nDisallow: /products/\n'),
    );
    const d = await new HttpRobotsPolicy(client, {
      userAgentToken: 'OtroBot',
    }).check({
      domain: 'tienda.example',
      productPaths: ['products/'],
    });
    expect(d.allowed).toBe(false);
    expect(d.blockedPaths).toEqual(['products/']);
  });

  it('evalua las rutas contra el origen de robots.txt, aunque robots.txt se sirva desde un dominio redirigido', async () => {
    const { client } = stubClient(
      fakeResponse(
        200,
        'User-agent: *\nDisallow: /p/\n',
        'https://www.tienda.example/robots.txt',
      ),
    );
    const d = await new HttpRobotsPolicy(client).check({
      domain: 'tienda.example',
      productPaths: ['/p/'],
    });
    expect(d.allowed).toBe(false);
  });
});

describe('Crawl-delay y limitador', () => {
  it('el Crawl-delay mayor que el minimo propio gana al espaciar peticiones', async () => {
    let t = 0;
    const sleeps: number[] = [];
    const limiter = new HostRateLimiter({
      now: () => t,
      sleep: (ms) => {
        sleeps.push(ms);
        t += ms;
        return Promise.resolve();
      },
    });
    const decision = await decide('User-agent: *\nCrawl-delay: 5\n');
    const interval = Math.max(1000, decision.crawlDelayMs ?? 0);
    await limiter.wait('tienda.example', interval);
    await limiter.wait('tienda.example', interval);
    expect(sleeps).toEqual([5000]);
  });
});

describe('parseRobotsRules (por URL)', () => {
  const URL_ROBOTS = 'https://tienda.example/robots.txt';
  const robots = `User-agent: *
Disallow: /admin/
Disallow: /carrito

User-agent: DentSupplyBot
Allow: /admin/publico/
Disallow: /admin/
Disallow: /privado/
Crawl-delay: 3

Sitemap: https://tienda.example/sitemap.xml
Sitemap: https://tienda.example/otro.xml.gz
`;

  it('decide por URL para el User-Agent de DentSupply (su grupo, no el comodín)', () => {
    const rules = parseRobotsRules(URL_ROBOTS, robots);
    expect(rules.isAllowed('https://tienda.example/p/1')).toBe(true);
    expect(rules.isAllowed('https://tienda.example/carrito')).toBe(true);
    expect(rules.isAllowed('https://tienda.example/privado/x')).toBe(false);
    expect(rules.isAllowed('https://tienda.example/admin/x')).toBe(false);
    expect(rules.isAllowed('https://tienda.example/admin/publico/x')).toBe(
      true,
    );
  });

  it('entrega el Crawl-delay en ms y los sitemaps declarados en orden', () => {
    const rules = parseRobotsRules(URL_ROBOTS, robots);
    expect(rules.crawlDelayMs).toBe(3000);
    expect(rules.sitemaps).toEqual([
      'https://tienda.example/sitemap.xml',
      'https://tienda.example/otro.xml.gz',
    ]);
  });

  it('sin grupo propio rige el comodín; sin Crawl-delay es null', () => {
    const rules = parseRobotsRules(URL_ROBOTS, 'User-agent: *\nDisallow: /x\n');
    expect(rules.isAllowed('https://tienda.example/x/1')).toBe(false);
    expect(rules.isAllowed('https://tienda.example/y')).toBe(true);
    expect(rules.crawlDelayMs).toBeNull();
  });

  it('una URL de otro origen nunca está permitida', () => {
    const rules = parseRobotsRules(URL_ROBOTS, 'User-agent: *\nAllow: /\n');
    expect(rules.isAllowed('https://otro.example/p')).toBe(false);
  });

  it('un sitio sin robots.txt lo permite todo', () => {
    expect(
      ALLOW_ALL_ROBOTS.isAllowed('https://tienda.example/lo-que-sea'),
    ).toBe(true);
    expect(ALLOW_ALL_ROBOTS.crawlDelayMs).toBeNull();
    expect(ALLOW_ALL_ROBOTS.sitemaps).toEqual([]);
  });
});
