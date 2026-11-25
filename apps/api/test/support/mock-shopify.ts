import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import {
  createEgressClient,
  type EgressClient,
  type EgressRequest,
} from '@dentsupply/egress';
import {
  SHOPIFY_API_VERSION,
  signOAuthCallback,
  signWebhookBody,
} from '@dentsupply/integrations';

export interface MockVariant {
  id: string;
  title?: string;
  sku?: string | null;
  barcode?: string | null;
  price: string;
  inventoryQuantity?: number | null;
  inventoryPolicy?: 'DENY' | 'CONTINUE';
  tracked?: boolean;
  inventoryItemId?: string;
}

export interface MockProduct {
  id: string;
  title: string;
  handle?: string;
  vendor?: string;
  status?: 'ACTIVE' | 'DRAFT' | 'ARCHIVED';
  onlineStoreUrl?: string | null;
  variants: MockVariant[];
}

export interface MockShop {
  domain: string;
  clientId: string;
  clientSecret: string;
  currencyCode: string;
  products: MockProduct[];
  /** Scopes the merchant "grants" (defaults to the requested ones). */
  grantScope: string | null;
  /** Access tokens currently valid. */
  validTokens: Set<string>;
  /** Refresh tokens currently valid, and what they were issued for. */
  validRefreshTokens: Set<string>;
  /** Authorization codes issued by `authorize`. */
  codes: Map<string, { scope: string }>;
  /** The next N GraphQL calls answer THROTTLED. */
  throttle: { remaining: number; restoreRate: number };
  /** Answers every GraphQL call with this HTTP status (e.g. 401). */
  forceStatus: number | null;
  /** Lifetime reported for access tokens. */
  expiresIn: number;
  webhookTopics: string[];
  /** Webhook subscriptions answer a userError (e.g. a missing scope). */
  failWebhooks: boolean;
  /** Every secret this shop ever issued (codes, access and refresh tokens). */
  issued: string[];
}

export interface RecordedRequest {
  shop: string;
  path: string;
  /** GraphQL operation name, or `oauth:code` / `oauth:refresh`. */
  operation: string;
  token: string | null;
  variables: Record<string, unknown>;
  form: Record<string, string>;
}

const readBody = (req: IncomingMessage): Promise<string> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });

const send = (res: ServerResponse, status: number, body: unknown): void => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

const cursorOf = (index: number): string =>
  Buffer.from(`c:${index}`).toString('base64');
const indexOf = (cursor: unknown): number => {
  if (typeof cursor !== 'string') return 0;
  const m = Buffer.from(cursor, 'base64')
    .toString()
    .match(/^c:(\d+)$/);
  return m ? Number(m[1]) : 0;
};

/**
 * A local Shopify: OAuth (authorize result + access_token endpoint with
 * refresh), the GraphQL Admin API (products, variants, inventory, webhook
 * subscriptions, pagination, throttling) and helpers to sign callbacks and
 * webhooks exactly as Shopify does. Plain HTTP on 127.0.0.1, reached through
 * the test-only egress allowlist.
 */
export class MockShopify {
  readonly shops = new Map<string, MockShop>();
  readonly requests: RecordedRequest[] = [];
  private server!: Server;
  private readonly sockets = new Set<import('node:net').Socket>();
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

  addShop(
    domain: string,
    options: Partial<MockShop> & { clientId: string; clientSecret: string },
  ): MockShop {
    const shop: MockShop = {
      domain,
      currencyCode: 'CLP',
      products: [],
      grantScope: null,
      validTokens: new Set(),
      validRefreshTokens: new Set(),
      codes: new Map(),
      throttle: { remaining: 0, restoreRate: 1000 },
      forceStatus: null,
      expiresIn: 3600,
      webhookTopics: [],
      failWebhooks: false,
      issued: [],
      ...options,
    };
    this.shops.set(domain, shop);
    return shop;
  }

  shop(domain: string): MockShop {
    const shop = this.shops.get(domain);
    if (!shop) throw new Error(`mock shop ${domain} not registered`);
    return shop;
  }

  /** What the browser brings back from Shopify after the merchant approves. */
  authorize(
    domain: string,
    authorizeUrl: string,
    overrides: { state?: string; extra?: Record<string, string> } = {},
  ): Record<string, string> {
    const shop = this.shop(domain);
    const url = new URL(authorizeUrl);
    const code = `code-${randomBytes(6).toString('hex')}`;
    shop.issued.push(code);
    shop.codes.set(code, {
      scope: shop.grantScope ?? url.searchParams.get('scope') ?? '',
    });
    return this.signedQuery(domain, {
      code,
      shop: domain,
      state: overrides.state ?? url.searchParams.get('state') ?? '',
      timestamp: String(Math.floor(Date.now() / 1000)),
      ...overrides.extra,
    });
  }

  signedQuery(
    domain: string,
    query: Record<string, string>,
  ): Record<string, string> {
    const secret = this.shop(domain).clientSecret;
    return { ...query, hmac: signOAuthCallback(query, secret) };
  }

  /** Headers and body of a webhook, signed like Shopify does. */
  webhook(
    domain: string,
    topic: string,
    payload: unknown,
    options: {
      webhookId?: string;
      triggeredAt?: Date;
      secret?: string;
      signature?: string | null;
    } = {},
  ): { body: string; headers: Record<string, string> } {
    const body = JSON.stringify(payload);
    const secret = options.secret ?? this.shop(domain).clientSecret;
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'x-shopify-topic': topic,
      'x-shopify-shop-domain': domain,
      'x-shopify-api-version': SHOPIFY_API_VERSION,
      'x-shopify-webhook-id':
        options.webhookId ?? `wh-${randomBytes(8).toString('hex')}`,
      'x-shopify-event-id': `ev-${randomBytes(8).toString('hex')}`,
      'x-shopify-triggered-at': (
        options.triggeredAt ?? new Date()
      ).toISOString(),
    };
    if (options.signature !== null) {
      headers['x-shopify-hmac-sha256'] =
        options.signature ?? signWebhookBody(body, secret);
    }
    return { body, headers };
  }

  operations(name?: string): RecordedRequest[] {
    return this.requests.filter(
      (r) => name === undefined || r.operation === name,
    );
  }

  // ---- HTTP -------------------------------------------------------------

  private async handle(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const domain = String(req.headers['x-test-shop'] ?? '');
    const shop = this.shops.get(domain);
    const body = await readBody(req);
    const path = (req.url ?? '').split('?')[0] ?? '';
    if (!shop) return send(res, 404, { error: 'unknown shop' });

    if (path === '/admin/oauth/access_token') {
      return this.oauth(shop, body, path, res);
    }
    if (path === `/admin/api/${SHOPIFY_API_VERSION}/graphql.json`) {
      return this.graphql(shop, req, body, path, res);
    }
    return send(res, 404, { error: 'not found' });
  }

  private oauth(
    shop: MockShop,
    body: string,
    path: string,
    res: ServerResponse,
  ): void {
    const form = Object.fromEntries(new URLSearchParams(body)) as Record<
      string,
      string
    >;
    const operation =
      form.grant_type === 'refresh_token' ? 'oauth:refresh' : 'oauth:code';
    this.requests.push({
      shop: shop.domain,
      path,
      operation,
      token: null,
      variables: {},
      form,
    });
    if (
      form.client_id !== shop.clientId ||
      form.client_secret !== shop.clientSecret
    ) {
      return send(res, 401, { error: 'invalid_client' });
    }
    const issue = (scope: string) => {
      const accessToken = `shpua_${randomBytes(10).toString('hex')}`;
      const refreshToken = `shprt_${randomBytes(10).toString('hex')}`;
      shop.validTokens.add(accessToken);
      shop.validRefreshTokens.add(refreshToken);
      shop.issued.push(accessToken, refreshToken);
      return {
        access_token: accessToken,
        scope,
        expires_in: shop.expiresIn,
        refresh_token: refreshToken,
        refresh_token_expires_in: 7_776_000,
      };
    };
    if (operation === 'oauth:refresh') {
      if (!shop.validRefreshTokens.delete(form.refresh_token ?? '')) {
        return send(res, 400, { error: 'invalid_request' });
      }
      // A refreshed token replaces the previous access tokens.
      shop.validTokens.clear();
      return send(
        res,
        200,
        issue(shop.grantScope ?? 'read_products,read_inventory'),
      );
    }
    const code = shop.codes.get(form.code ?? '');
    if (!code || form.expiring !== '1')
      return send(res, 400, { error: 'invalid_request' });
    shop.codes.delete(form.code ?? '');
    return send(res, 200, issue(code.scope));
  }

  private graphql(
    shop: MockShop,
    req: IncomingMessage,
    body: string,
    path: string,
    res: ServerResponse,
  ): void {
    const token = String(req.headers['x-shopify-access-token'] ?? '') || null;
    const parsed = JSON.parse(body) as {
      query: string;
      variables?: Record<string, unknown>;
    };
    const operation =
      parsed.query.match(/(?:query|mutation)\s+(\w+)/)?.[1] ?? 'anonymous';
    const variables = parsed.variables ?? {};
    this.requests.push({
      shop: shop.domain,
      path,
      operation,
      token,
      variables,
      form: {},
    });
    if (shop.forceStatus !== null)
      return send(res, shop.forceStatus, { errors: 'forced' });
    if (!token || !shop.validTokens.has(token))
      return send(res, 401, { errors: 'Unauthorized' });
    if (shop.throttle.remaining > 0) {
      shop.throttle.remaining -= 1;
      return send(res, 200, {
        errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }],
        extensions: {
          cost: {
            requestedQueryCost: 500,
            actualQueryCost: null,
            throttleStatus: {
              maximumAvailable: 1000,
              currentlyAvailable: 0,
              restoreRate: shop.throttle.restoreRate,
            },
          },
        },
      });
    }
    const first = Number(variables.first ?? 10);
    const variantsFirst = Number(variables.variantsFirst ?? 25);
    const shopNode = {
      currencyCode: shop.currencyCode,
      myshopifyDomain: shop.domain,
    };
    const variantNode = (v: MockVariant) => ({
      id: v.id,
      title: v.title ?? 'Default Title',
      sku: v.sku ?? null,
      barcode: v.barcode ?? null,
      price: v.price,
      inventoryQuantity: v.inventoryQuantity ?? null,
      inventoryPolicy: v.inventoryPolicy ?? 'DENY',
      inventoryItem: {
        id:
          v.inventoryItemId ?? v.id.replace('ProductVariant', 'InventoryItem'),
        tracked: v.tracked ?? false,
      },
    });
    const page = <T>(items: T[], size: number, after: unknown) => {
      const start = indexOf(after);
      const slice = items.slice(start, start + size);
      const end = start + slice.length;
      return {
        nodes: slice,
        pageInfo: { hasNextPage: end < items.length, endCursor: cursorOf(end) },
      };
    };
    const productNode = (p: MockProduct) => ({
      id: p.id,
      title: p.title,
      handle: p.handle ?? 'producto',
      vendor: p.vendor ?? 'Marca Ejemplo A',
      status: p.status ?? 'ACTIVE',
      onlineStoreUrl:
        p.onlineStoreUrl ??
        `https://${shop.domain}/products/${p.handle ?? 'producto'}`,
      variants: page(p.variants.map(variantNode), variantsFirst, null),
    });
    const extensions = {
      cost: { requestedQueryCost: 100, actualQueryCost: 20 },
    };
    const ok = (data: unknown) => send(res, 200, { data, extensions });

    switch (operation) {
      case 'ShopifyProductsPage': {
        const products = page(shop.products, first, variables.after);
        return ok({
          shop: shopNode,
          products: { ...products, nodes: products.nodes.map(productNode) },
        });
      }
      case 'ShopifyVariantsPage': {
        const product = shop.products.find((p) => p.id === variables.productId);
        if (!product) return ok({ product: null });
        return ok({
          product: {
            id: product.id,
            variants: page(
              product.variants.map(variantNode),
              first,
              variables.after,
            ),
          },
        });
      }
      case 'ShopifyProduct': {
        const product = shop.products.find((p) => p.id === variables.id);
        return ok({
          shop: shopNode,
          product: product ? productNode(product) : null,
        });
      }
      case 'ShopifyInventoryItemProduct': {
        for (const p of shop.products) {
          for (const v of p.variants) {
            const itemId =
              v.inventoryItemId ??
              v.id.replace('ProductVariant', 'InventoryItem');
            if (itemId === variables.id) {
              return ok({
                inventoryItem: {
                  id: itemId,
                  variants: { nodes: [{ id: v.id, product: { id: p.id } }] },
                },
              });
            }
          }
        }
        return ok({ inventoryItem: null });
      }
      case 'ShopifyWebhookSubscribe': {
        if (shop.failWebhooks) {
          return ok({
            webhookSubscriptionCreate: {
              webhookSubscription: null,
              userErrors: [{ field: ['topic'], message: 'Access denied' }],
            },
          });
        }
        shop.webhookTopics.push(String(variables.topic));
        return ok({
          webhookSubscriptionCreate: {
            webhookSubscription: {
              id: 'gid://shopify/WebhookSubscription/1',
              topic: variables.topic,
            },
            userErrors: [],
          },
        });
      }
      case 'ShopifyShop':
        return ok({ shop: shopNode });
      default:
        return send(res, 200, { errors: [{ message: 'unknown operation' }] });
    }
  }
}

/**
 * The REAL egress client (SSRF guard, timeouts, headers) with the test-only
 * allowlist pointing at the mock. Requests to `https://<shop>.myshopify.com`
 * are rewritten to the mock's http origin and tagged with the shop; anything
 * else keeps its URL (and the production policy). Counts every request.
 */
export function egressTo(
  mock: MockShopify,
): EgressClient & { calls: EgressRequest[] } {
  const inner = createEgressClient({
    userAgent: 'DentSupplyBot/1.0 (+http://localhost:3000/bot)',
    env: { NODE_ENV: 'test', EGRESS_TEST_ALLOW_HOSTS: mock.host },
  });
  const calls: EgressRequest[] = [];
  return {
    calls,
    request: (req) => {
      calls.push(req);
      const url = new URL(req.url);
      if (!url.hostname.endsWith('.myshopify.com')) return inner.request(req);
      return inner.request({
        ...req,
        url: `${mock.origin}${url.pathname}${url.search}`,
        headers: { ...req.headers, 'x-test-shop': url.hostname },
      });
    },
  };
}
