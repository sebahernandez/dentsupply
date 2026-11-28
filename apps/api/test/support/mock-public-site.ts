import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { gzipSync } from 'node:zlib';
import {
  buildBotUserAgent,
  createEgressClient,
  type EgressClient,
  type EgressRequest,
} from '@dentsupply/egress';

/** The fictitious domain of the mock public site (a registered source). */
export const PUBLIC_HOST = 'tienda.publica.test';
/** A domain whose DNS answers a private address (SSRF through DNS). */
export const PRIVATE_SITE_HOST = 'interna.publica.test';
/** What the indexer must send as User-Agent. */
export const BOT_UA = buildBotUserAgent('http://localhost:3000');

export interface MockReply {
  status?: number;
  headers?: Record<string, string>;
  body?: string | Buffer;
}
export type MockRoute =
  MockReply | ((req: IncomingMessage, count: number) => MockReply);

export interface RecordedRequest {
  method: string;
  /** Path and query, exactly as requested. */
  url: string;
  headers: IncomingMessage['headers'];
}

/**
 * A local HTTP server that plays a public shop. Every request is recorded;
 * unknown paths are 404. With `cookies` it sets a cookie on every response,
 * to prove the indexer never sends one back.
 */
export class MockPublicSite {
  private server: Server | null = null;
  private readonly sockets = new Set<Socket>();
  private readonly routes = new Map<string, MockRoute>();
  private readonly counts = new Map<string, number>();
  readonly requests: RecordedRequest[] = [];
  cookies = false;
  origin = '';
  host = '';

  async start(): Promise<void> {
    this.server = createServer((req, res) => this.handle(req, res));
    this.server.on('connection', (socket) => {
      this.sockets.add(socket);
      socket.on('close', () => this.sockets.delete(socket));
    });
    await new Promise<void>((resolve) =>
      this.server?.listen(0, '127.0.0.1', resolve),
    );
    const { port } = this.server.address() as AddressInfo;
    this.origin = `http://127.0.0.1:${port}`;
    this.host = `127.0.0.1:${port}`;
  }

  async stop(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    await new Promise<void>((resolve) => {
      if (!this.server) return resolve();
      this.server.close(() => resolve());
    });
  }

  /** Forgets the routes and the recorded requests. */
  reset(): void {
    this.routes.clear();
    this.counts.clear();
    this.requests.length = 0;
    this.cookies = false;
  }

  route(path: string, route: MockRoute): this {
    this.routes.set(path, route);
    return this;
  }

  /** Paths requested, in order, query included. */
  paths(): string[] {
    return this.requests.map((r) => r.url);
  }

  /** Requests made to a path (exact, query included) or matching a pattern. */
  hits(match: string | RegExp): number {
    return this.requests.filter((r) =>
      typeof match === 'string' ? r.url === match : match.test(r.url),
    ).length;
  }

  private handle(req: IncomingMessage, res: ServerResponse): void {
    const url = req.url ?? '/';
    this.requests.push({
      method: req.method ?? '',
      url,
      headers: req.headers,
    });
    const count = (this.counts.get(url) ?? 0) + 1;
    this.counts.set(url, count);
    const route = this.routes.get(url) ?? this.routes.get(url.split('?')[0]!);
    const reply: MockReply = route
      ? typeof route === 'function'
        ? route(req, count)
        : route
      : { status: 404, body: '<html><body>no encontrado</body></html>' };
    const headers: Record<string, string> = {
      'content-type': 'text/html; charset=utf-8',
      ...reply.headers,
    };
    if (this.cookies) headers['set-cookie'] = 'sesion=abc123; Path=/; HttpOnly';
    res.writeHead(reply.status ?? 200, headers);
    res.end(reply.body ?? '');
  }
}

// ---- builders ----------------------------------------------------------

export const text = (body: string, status = 200): MockReply => ({
  status,
  headers: { 'content-type': 'text/plain; charset=utf-8' },
  body,
});

export const robotsTxt = (...lines: string[]): MockReply =>
  text(lines.join('\n'));

export const xml = (body: string, status = 200): MockReply => ({
  status,
  headers: { 'content-type': 'application/xml' },
  body,
});

const SITEMAP_NS = 'http://www.sitemaps.org/schemas/sitemap/0.9';

export const urlsetXml = (urls: string[]): string =>
  `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="${SITEMAP_NS}">${urls
    .map((u) => `<url><loc>${u}</loc></url>`)
    .join('')}</urlset>`;

export const sitemapIndexXml = (urls: string[]): string =>
  `<?xml version="1.0" encoding="UTF-8"?><sitemapindex xmlns="${SITEMAP_NS}">${urls
    .map((u) => `<sitemap><loc>${u}</loc></sitemap>`)
    .join('')}</sitemapindex>`;

export const gzipped = (body: string, headers: Record<string, string> = {}) =>
  ({
    headers: { 'content-type': 'application/gzip', ...headers },
    body: gzipSync(Buffer.from(body)),
  }) satisfies MockReply;

/** An absolute URL on the public site. */
export const site = (path: string): string => `https://${PUBLIC_HOST}${path}`;

export const html = (body: string, head = ''): MockReply => ({
  body: `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Tienda</title>${head}</head><body>${body}</body></html>`,
});

export interface ProductMarkup {
  name?: string;
  sku?: string;
  brand?: string;
  gtin13?: string;
  mpn?: string;
  description?: string;
  url?: string;
  price?: string | number;
  currency?: string;
  availability?: string;
  [key: string]: unknown;
}

/** The JSON-LD Product node of a shop page. */
export function productNode(p: ProductMarkup = {}): Record<string, unknown> {
  const {
    name = 'Resina Compuesta Flow',
    sku,
    brand,
    gtin13,
    mpn,
    description,
    url,
    price = '12990',
    currency = 'CLP',
    availability = 'https://schema.org/InStock',
    ...extra
  } = p;
  return {
    '@type': 'Product',
    name,
    ...(sku ? { sku } : {}),
    ...(brand ? { brand: { '@type': 'Brand', name: brand } } : {}),
    ...(gtin13 ? { gtin13 } : {}),
    ...(mpn ? { mpn } : {}),
    ...(description ? { description } : {}),
    ...(url ? { url } : {}),
    offers: { '@type': 'Offer', price, priceCurrency: currency, availability },
    ...extra,
  };
}

export const jsonLd = (data: unknown): string =>
  // `</` is escaped as sites do, so a description with HTML cannot end the script.
  `<script type="application/ld+json">${(typeof data === 'string' ? data : JSON.stringify(data)).replaceAll('</', '<\\/')}</script>`;

/** A product page with one Product in JSON-LD. */
export const productPage = (p: ProductMarkup = {}): MockReply =>
  html(
    '<h1>Producto</h1>',
    jsonLd({ '@context': 'https://schema.org', ...productNode(p) }),
  );

// ---- the egress client the tests give the connector --------------------

export interface TestEgress extends EgressClient {
  /** Every request the connector asked for, as it asked (before rewriting). */
  calls: EgressRequest[];
  /** Waits the rate limiter asked for, in ms (no real time is spent). */
  sleeps: number[];
  hostsCalled(): string[];
  /** Clears the log and moves the virtual clock on, so a test starts fresh. */
  reset(): void;
}

/**
 * The REAL egress client (SSRF guard, DNS pinning, timeouts, rate limiter,
 * fixed User-Agent) with the test-only allowlist pointing at the mock.
 * `https://<PUBLIC_HOST>/...` is rewritten to the mock's http origin (and the
 * answer's URLs rewritten back); `PRIVATE_SITE_HOST` resolves to 10.0.0.5, so
 * the production policy refuses it. The rate limiter runs on a virtual clock:
 * each wait is recorded and advances it, so spacing is asserted, not slept.
 */
export function egressToSite(mock: MockPublicSite): TestEgress {
  let virtualNow = Date.now();
  const sleeps: number[] = [];
  const inner = createEgressClient({
    userAgent: BOT_UA,
    env: { NODE_ENV: 'test', EGRESS_TEST_ALLOW_HOSTS: mock.host },
    resolver: (hostname) => {
      if (hostname === PRIVATE_SITE_HOST) {
        return Promise.resolve([{ address: '10.0.0.5', family: 4 }]);
      }
      return Promise.reject(new Error(`no DNS for ${hostname} in tests`));
    },
    now: () => virtualNow,
    sleep: (ms) => {
      sleeps.push(ms);
      virtualNow += ms;
      return Promise.resolve();
    },
  });
  const back = (url: string): string =>
    url.startsWith(mock.origin)
      ? `https://${PUBLIC_HOST}${url.slice(mock.origin.length)}`
      : url;
  const calls: EgressRequest[] = [];
  return {
    calls,
    sleeps,
    reset: () => {
      calls.length = 0;
      sleeps.length = 0;
      virtualNow += 3_600_000;
    },
    hostsCalled: () => [...new Set(calls.map((c) => new URL(c.url).hostname))],
    request: async (req) => {
      calls.push(req);
      const url = new URL(req.url);
      if (url.hostname !== PUBLIC_HOST) return inner.request(req);
      const res = await inner.request({
        ...req,
        url: `${mock.origin}${url.pathname}${url.search}`,
      });
      return { ...res, url: back(res.url), redirects: res.redirects.map(back) };
    },
  };
}

/**
 * A small healthy site: robots.txt declaring one sitemap, and `count`
 * product pages `/p/1..count` ("Producto n", sku SKU-n, price 1000 CLP).
 */
export function basicSite(
  mock: MockPublicSite,
  count = 3,
  robotsLines: string[] = ['User-agent: *', 'Allow: /'],
): string[] {
  const paths = Array.from({ length: count }, (_, i) => `/p/${i + 1}`);
  mock.route(
    '/robots.txt',
    robotsTxt(...robotsLines, `Sitemap: ${site('/sitemap.xml')}`),
  );
  mock.route('/sitemap.xml', xml(urlsetXml(paths.map(site))));
  paths.forEach((path, i) =>
    mock.route(
      path,
      productPage({
        name: `Producto ${i + 1}`,
        sku: `SKU-${i + 1}`,
        price: '1000',
      }),
    ),
  );
  return paths;
}

/** The shared world of the public-indexing suites. */
export async function startMockWorld(): Promise<{
  mock: MockPublicSite;
  egress: TestEgress;
}> {
  const mock = new MockPublicSite();
  await mock.start();
  return { mock, egress: egressToSite(mock) };
}
