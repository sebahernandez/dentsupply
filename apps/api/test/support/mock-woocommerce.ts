import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { randomBytes } from 'node:crypto';
import {
  createEgressClient,
  type EgressClient,
  type EgressRequest,
} from '@dentsupply/egress';

export interface MockWooVariation {
  id: number;
  sku?: string;
  price: string;
  regular_price?: string;
  status?: string;
  manage_stock?: boolean | 'parent';
  stock_quantity?: number | null;
  stock_status?: string;
  backorders?: string;
  attributes?: { id: number; name: string; option: string }[];
  global_unique_id?: string;
  /** Modification instant (GMT). */
  modified?: Date;
}

export interface MockWooProduct {
  id: number;
  name: string;
  type?: 'simple' | 'variable' | 'grouped' | 'external';
  status?: string;
  sku?: string;
  price?: string;
  regular_price?: string;
  manage_stock?: boolean;
  stock_quantity?: number | null;
  stock_status?: string;
  backorders?: string;
  global_unique_id?: string;
  brands?: { id: number; name: string; slug: string }[];
  variations?: MockWooVariation[];
  /** Modification instant (GMT); defaults to the creation of the mock. */
  modified?: Date;
}

export interface MockWooKey {
  secret: string;
  permissions: 'read' | 'write' | 'read_write';
  revoked: boolean;
}

export interface MockWooStore {
  host: string;
  currency: string | null;
  products: MockWooProduct[];
  /** Consumer key -> its secret and permissions. */
  keys: Map<string, MockWooKey>;
  /** Answers every REST call with this status (401, 403, 429, 503...). */
  forceStatus: number | null;
  retryAfter: number | null;
  /** `/wp-json/` answers a redirect to this URL. */
  redirectIndexTo: string | null;
  /** The general-settings route does not exist (the system status answers). */
  noSettingsRoute: boolean;
  /** Permission the merchant "grants" at the next authorization. */
  grantPermissions: 'read' | 'write' | 'read_write';
  /** Every secret this store ever issued. */
  issued: string[];
}

export interface RecordedWooRequest {
  host: string;
  method: string;
  path: string;
  query: Record<string, string>;
  authorization: string | null;
  /** The ck/cs pair decoded from a Basic header, when present. */
  basic: { key: string; secret: string } | null;
}

const send = (
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void => {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
};

const iso = (date: Date): string => date.toISOString().slice(0, 19);

/**
 * A local WooCommerce: the REST API of `wc/v3` (products with the real
 * pagination headers, variations, the currency setting, the system status),
 * HTTP Basic authentication with read/write keys that can be revoked, the
 * forced failures of a real store (401, 403, 429, 5xx), and a simulation of
 * the `/wc-auth/v1/authorize` approval. Plain HTTP on 127.0.0.1, reached
 * through the test-only egress allowlist.
 */
export class MockWooCommerce {
  readonly stores = new Map<string, MockWooStore>();
  readonly requests: RecordedWooRequest[] = [];
  private server!: Server;
  private readonly sockets = new Set<Socket>();
  origin = '';
  host = '';

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      void this.handle(req, res).catch(() => {
        res.writeHead(500);
        res.end();
      });
    });
    this.server.on('connection', (socket) => {
      this.sockets.add(socket);
      socket.on('close', () => this.sockets.delete(socket));
    });
    await new Promise<void>((resolve) =>
      this.server.listen(0, '127.0.0.1', resolve),
    );
    const { port } = this.server.address() as AddressInfo;
    this.origin = `http://127.0.0.1:${port}`;
    this.host = `127.0.0.1:${port}`;
  }

  async stop(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  addStore(host: string, options: Partial<MockWooStore> = {}): MockWooStore {
    const store: MockWooStore = {
      host,
      currency: 'CLP',
      products: [],
      keys: new Map(),
      forceStatus: null,
      retryAfter: null,
      redirectIndexTo: null,
      noSettingsRoute: false,
      grantPermissions: 'read',
      issued: [],
      ...options,
    };
    this.stores.set(host, store);
    return store;
  }

  store(host: string): MockWooStore {
    const store = this.stores.get(host);
    if (!store) throw new Error(`mock store ${host} not registered`);
    return store;
  }

  /** Requests of one kind (`products`, `variations`, `settings`...). */
  rest(path: RegExp): RecordedWooRequest[] {
    return this.requests.filter((r) => path.test(r.path));
  }

  /**
   * What the merchant's WordPress does when the merchant approves
   * `/wc-auth/v1/authorize`: it creates the REST keys and builds the POST it
   * sends to `callback_url`, plus the `return_url` the browser goes to.
   */
  authorize(
    host: string,
    authorizationUrl: string,
    options: { permissions?: MockWooKey['permissions'] } = {},
  ): {
    callbackUrl: string;
    returnUrl: string;
    body: {
      key_id: number;
      user_id: string;
      consumer_key: string;
      consumer_secret: string;
      key_permissions: string;
    };
    consumerKey: string;
    consumerSecret: string;
  } {
    const store = this.store(host);
    const url = new URL(authorizationUrl);
    const permissions = options.permissions ?? store.grantPermissions;
    const consumerKey = `ck_${randomBytes(20).toString('hex')}`;
    const consumerSecret = `cs_${randomBytes(20).toString('hex')}`;
    store.keys.set(consumerKey, {
      secret: consumerSecret,
      permissions,
      revoked: false,
    });
    store.issued.push(consumerKey, consumerSecret);
    return {
      callbackUrl: url.searchParams.get('callback_url') ?? '',
      returnUrl: url.searchParams.get('return_url') ?? '',
      body: {
        key_id: store.keys.size,
        user_id: url.searchParams.get('user_id') ?? '',
        consumer_key: consumerKey,
        consumer_secret: consumerSecret,
        key_permissions: permissions,
      },
      consumerKey,
      consumerSecret,
    };
  }

  /** The merchant deletes the key in WooCommerce > Ajustes > Avanzado > REST. */
  revokeKey(host: string, consumerKey: string): void {
    const key = this.store(host).keys.get(consumerKey);
    if (key) key.revoked = true;
  }

  // ---- HTTP -----------------------------------------------------------

  private async handle(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const host = String(req.headers['x-test-shop'] ?? '');
    const store = this.stores.get(host);
    const url = new URL(req.url ?? '/', 'http://mock');
    const query = Object.fromEntries(url.searchParams.entries());
    const authorization =
      typeof req.headers.authorization === 'string'
        ? req.headers.authorization
        : null;
    let basic: RecordedWooRequest['basic'] = null;
    if (authorization?.startsWith('Basic ')) {
      const decoded = Buffer.from(authorization.slice(6), 'base64').toString();
      const at = decoded.indexOf(':');
      if (at > 0) {
        basic = { key: decoded.slice(0, at), secret: decoded.slice(at + 1) };
      }
    }
    this.requests.push({
      host,
      method: req.method ?? 'GET',
      path: url.pathname,
      query,
      authorization,
      basic,
    });
    if (!store) return send(res, 404, { code: 'no_store' });

    if (url.pathname === '/wp-json/' || url.pathname === '/wp-json') {
      if (store.redirectIndexTo) {
        res.writeHead(302, { location: store.redirectIndexTo });
        return void res.end();
      }
      return send(res, 200, { namespaces: ['wc/v3'] });
    }

    const rest = url.pathname.match(/^\/wp-json\/wc\/v3(\/.*)$/);
    if (!rest) return send(res, 404, { code: 'rest_no_route' });
    const path = rest[1] as string;

    if (store.forceStatus !== null) {
      return send(
        res,
        store.forceStatus,
        { code: 'forced' },
        store.retryAfter === null
          ? {}
          : { 'retry-after': String(store.retryAfter) },
      );
    }
    // HTTP Basic over https: the keys are valid and not revoked.
    const key = basic ? store.keys.get(basic.key) : undefined;
    if (!basic || !key || key.secret !== basic.secret || key.revoked) {
      return send(res, 401, { code: 'woocommerce_rest_cannot_view' });
    }
    if (url.searchParams.has('consumer_key')) {
      // The platform must never put keys in a query string.
      return send(res, 400, { code: 'keys_in_query' });
    }

    if (path === '/settings/general/woocommerce_currency') {
      if (store.noSettingsRoute || store.currency === null) {
        return send(res, 404, { code: 'rest_no_route' });
      }
      return send(res, 200, {
        id: 'woocommerce_currency',
        value: store.currency,
      });
    }
    if (path === '/system_status') {
      return send(res, 200, { settings: { currency: store.currency } });
    }
    if (path === '/products') return this.products(store, query, res);
    const variations = path.match(/^\/products\/(\d+)\/variations$/);
    if (variations) {
      return this.variations(store, Number(variations[1]), query, res);
    }
    return send(res, 404, { code: 'rest_no_route' });
  }

  private paginate<T>(
    items: T[],
    query: Record<string, string>,
    res: ServerResponse,
  ): void {
    const perPage = Math.min(Number(query.per_page ?? 10) || 10, 100);
    const page = Math.max(Number(query.page ?? 1) || 1, 1);
    const totalPages = Math.max(1, Math.ceil(items.length / perPage));
    send(res, 200, items.slice((page - 1) * perPage, page * perPage), {
      'x-wp-total': String(items.length),
      'x-wp-totalpages': String(totalPages),
    });
  }

  private products(
    store: MockWooStore,
    query: Record<string, string>,
    res: ServerResponse,
  ): void {
    let list = store.products.slice();
    if (query.status && query.status !== 'any') {
      list = list.filter((p) => (p.status ?? 'publish') === query.status);
    }
    if (query.modified_after) {
      // With dates_are_gmt the date is a GMT instant; without it the store
      // would read it in its own timezone (never asked by the platform).
      const after = Date.parse(`${query.modified_after}Z`);
      const gmt = query.dates_are_gmt === 'true';
      list = list.filter((p) => {
        const modified = (p.modified ?? new Date(0)).getTime();
        return gmt ? modified > after : modified > after - 3 * 3_600_000;
      });
    }
    list.sort((a, b) => a.id - b.id);
    this.paginate(
      list.map((p) => this.productJson(store, p)),
      query,
      res,
    );
  }

  private variations(
    store: MockWooStore,
    productId: number,
    query: Record<string, string>,
    res: ServerResponse,
  ): void {
    const product = store.products.find((p) => p.id === productId);
    if (!product)
      return send(res, 404, { code: 'woocommerce_rest_product_invalid_id' });
    this.paginate(
      (product.variations ?? []).map((v) =>
        this.variationJson(store, product, v),
      ),
      query,
      res,
    );
  }

  private productJson(store: MockWooStore, p: MockWooProduct) {
    const modified = p.modified ?? new Date(0);
    return {
      id: p.id,
      name: p.name,
      slug: `producto-${p.id}`,
      permalink: `https://${store.host}/producto/${p.id}/`,
      date_modified: iso(new Date(modified.getTime() - 3 * 3_600_000)),
      date_modified_gmt: iso(modified),
      type: p.type ?? 'simple',
      status: p.status ?? 'publish',
      sku: p.sku ?? '',
      price: p.price ?? '',
      regular_price: p.regular_price ?? p.price ?? '',
      manage_stock: p.manage_stock ?? false,
      stock_quantity: p.stock_quantity ?? null,
      stock_status: p.stock_status ?? 'instock',
      backorders: p.backorders ?? 'no',
      global_unique_id: p.global_unique_id ?? '',
      brands: p.brands ?? [],
      variations: (p.variations ?? []).map((v) => v.id),
      meta_data: [],
    };
  }

  private variationJson(
    store: MockWooStore,
    p: MockWooProduct,
    v: MockWooVariation,
  ) {
    const modified = v.modified ?? p.modified ?? new Date(0);
    return {
      id: v.id,
      permalink: `https://${store.host}/producto/${p.id}/?variation=${v.id}`,
      date_modified_gmt: iso(modified),
      sku: v.sku ?? '',
      price: v.price,
      regular_price: v.regular_price ?? v.price,
      status: v.status ?? 'publish',
      manage_stock: v.manage_stock ?? false,
      stock_quantity: v.stock_quantity ?? null,
      stock_status: v.stock_status ?? 'instock',
      backorders: v.backorders ?? 'no',
      attributes: v.attributes ?? [],
      global_unique_id: v.global_unique_id ?? '',
      meta_data: [],
    };
  }
}

export const WOO_HOST = 'tienda-woo.woo.test';
/** Hostnames the test egress resolves to a private address (DNS rebinding). */
export const PRIVATE_DNS_HOST = 'interna.tienda-privada.test';

/**
 * The REAL egress client (SSRF guard, timeouts, headers) with the test-only
 * allowlist pointing at the mock. Requests to `https://<name>.woo.test` are
 * rewritten to the mock's http origin and tagged with the store; anything else
 * keeps its URL and the production policy (the DNS of PRIVATE_DNS_HOST
 * resolves to 10.0.0.5). Counts and records every request.
 */
export function egressToWoo(
  mock: MockWooCommerce,
): EgressClient & { calls: EgressRequest[] } {
  const inner = createEgressClient({
    userAgent: 'DentSupplyBot/1.0 (+http://localhost:3000/bot)',
    env: { NODE_ENV: 'test', EGRESS_TEST_ALLOW_HOSTS: mock.host },
    resolver: (hostname) => {
      if (hostname === PRIVATE_DNS_HOST) {
        return Promise.resolve([{ address: '10.0.0.5', family: 4 }]);
      }
      return Promise.reject(new Error(`no DNS for ${hostname} in tests`));
    },
  });
  const calls: EgressRequest[] = [];
  return {
    calls,
    request: (req) => {
      calls.push(req);
      const url = new URL(req.url);
      if (!url.hostname.endsWith('.woo.test')) return inner.request(req);
      return inner
        .request({
          ...req,
          url: `${mock.origin}${url.pathname}${url.search}`,
          headers: { ...req.headers, 'x-test-shop': url.hostname },
        })
        .then((res) =>
          // Without redirects the final URL is the one the caller asked for.
          res.redirects.length === 0 ? { ...res, url: req.url } : res,
        );
    },
  };
}
