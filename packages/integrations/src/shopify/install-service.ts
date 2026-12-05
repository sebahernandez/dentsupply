import type { Prisma, PrismaClient } from '@dentsupply/db';
import {
  defaultSyncPolicy,
  initialSourceStatus,
  noopLogger,
  type LoggerPort,
  type PrismaCatalogStore,
  type ReconciliationQueue,
} from '@dentsupply/catalog';
import type { EgressClient } from '@dentsupply/egress';
import { SHOPIFY_SCOPES, SHOPIFY_WEBHOOK_SUBSCRIPTIONS } from './constants.js';
import {
  tokenFromResponse,
  type ShopifyCredentialService,
} from './credentials.js';
import { parseShopDomain } from './domain.js';
import {
  ShopifyGraphqlClient,
  type GraphqlClientOptions,
} from './graphql-client.js';
import { verifyOAuthCallbackHmac } from './hmac.js';
import {
  ShopifyOAuthError,
  buildAuthorizeUrl,
  exchangeAuthorizationCode,
  scopesMatch,
} from './oauth.js';
import { WEBHOOK_SUBSCRIBE_MUTATION } from './operations.js';
import { PrismaStateRepository, ShopifyStateStore } from './state-store.js';

/** Why an install did not start or did not complete. Never carries details. */
export type ShopifyInstallFailure =
  | 'INVALID_SHOP'
  | 'APP_NOT_CONFIGURED'
  | 'SHOP_ALREADY_CONNECTED'
  | 'INVALID_REQUEST'
  | 'INVALID_STATE'
  | 'DENIED'
  | 'INVALID_SIGNATURE'
  | 'NOT_ALLOWED'
  | 'EXCHANGE_FAILED'
  | 'SCOPE_MISMATCH';

export class ShopifyInstallError extends Error {
  constructor(readonly code: ShopifyInstallFailure) {
    super(code);
    this.name = 'ShopifyInstallError';
  }
}

export type CompleteResult =
  | {
      ok: true;
      sourceId: string;
      supplierId: string;
      shop: string;
      /** Topics that could not be subscribed (the daily reconciliation covers them). */
      webhooksFailed: string[];
    }
  | { ok: false; code: ShopifyInstallFailure };

export interface ShopifyInstallDeps {
  prisma: PrismaClient;
  store: Pick<PrismaCatalogStore, 'withLock'>;
  credentials: ShopifyCredentialService;
  egress: EgressClient;
  /** Where the full sync of a new connection is requested. */
  reconciliation: ReconciliationQueue;
  /**
   * Whether this member of the supplier may connect right now: OWNER or
   * MANAGER of an approved supplier with a subscription in force. Evaluated
   * again at the callback, not only when the flow starts.
   */
  authorize(supplierId: string, userId: string): Promise<boolean>;
  /** Public origin Shopify reaches the API on (callback and webhooks). */
  apiPublicUrl: string;
  now?: () => Date;
  logger?: LoggerPort;
  graphql?: GraphqlClientOptions;
}

/**
 * The OAuth authorization code grant of a non-embedded Shopify app (HU-031).
 * Before anything is stored the callback must prove: a single-use `state`
 * bound to the supplier, the user and the session that started it, the
 * callback HMAC (constant time, with the supplier's own client secret), a
 * `*.myshopify.com` shop equal to the one requested, a still-authorized member
 * and granted scopes equal to the requested ones. Any failure leaves no token
 * and no source behind.
 */
export class ShopifyInstallService {
  private readonly now: () => Date;
  private readonly logger: LoggerPort;
  private readonly states: ShopifyStateStore;

  constructor(private readonly deps: ShopifyInstallDeps) {
    this.now = deps.now ?? (() => new Date());
    this.logger = deps.logger ?? noopLogger;
    this.states = new ShopifyStateStore(
      new PrismaStateRepository(deps.prisma),
      this.now,
    );
  }

  get redirectUri(): string {
    return `${this.deps.apiPublicUrl.replace(/\/+$/, '')}/integrations/shopify/callback`;
  }

  get webhookUri(): string {
    return `${this.deps.apiPublicUrl.replace(/\/+$/, '')}/webhooks/shopify`;
  }

  /** Step 1: validates the shop and returns where to send the merchant. */
  async start(input: {
    supplierId: string;
    userId: string;
    sessionId: string;
    shop: unknown;
  }): Promise<{ authorizationUrl: string; expiresAt: Date }> {
    const shop = parseShopDomain(input.shop);
    if (!shop) throw new ShopifyInstallError('INVALID_SHOP');
    const app = await this.deps.credentials.getApp(input.supplierId);
    if (!app) throw new ShopifyInstallError('APP_NOT_CONFIGURED');
    if (
      await this.connectedElsewhere(this.deps.prisma, shop, input.supplierId)
    ) {
      throw new ShopifyInstallError('SHOP_ALREADY_CONNECTED');
    }
    const { state, expiresAt } = await this.states.issue({
      supplierId: input.supplierId,
      userId: input.userId,
      sessionId: input.sessionId,
      shop,
    });
    return {
      authorizationUrl: buildAuthorizeUrl({
        shop,
        clientId: app.clientId,
        scopes: SHOPIFY_SCOPES,
        redirectUri: this.redirectUri,
        state,
      }),
      expiresAt,
    };
  }

  /** Step 2: the callback. Never throws for a rejected authorization. */
  async complete(input: {
    query: Record<string, unknown>;
    userId: string;
    sessionId: string;
  }): Promise<CompleteResult> {
    const { query } = input;
    // Single use, unexpired, same user, same session.
    const consumed = await this.states.consume(query.state, input);
    if (!consumed.ok) return { ok: false, code: 'INVALID_STATE' };
    const row = consumed.state;

    const shop = parseShopDomain(query.shop);
    // The shop of the callback must be the one this flow was started for.
    if (!shop || shop !== row.shop || query.shop !== row.shop) {
      return { ok: false, code: 'INVALID_SHOP' };
    }
    if (typeof query.error === 'string') return { ok: false, code: 'DENIED' };

    let app;
    try {
      app = await this.deps.credentials.getApp(row.supplierId);
    } catch {
      return { ok: false, code: 'EXCHANGE_FAILED' };
    }
    if (!app) return { ok: false, code: 'INVALID_REQUEST' };
    if (!verifyOAuthCallbackHmac(query, app.clientSecret)) {
      return { ok: false, code: 'INVALID_SIGNATURE' };
    }
    if (!(await this.deps.authorize(row.supplierId, input.userId))) {
      return { ok: false, code: 'NOT_ALLOWED' };
    }
    const code = typeof query.code === 'string' ? query.code : '';
    if (code === '') return { ok: false, code: 'INVALID_REQUEST' };

    let granted;
    try {
      granted = await exchangeAuthorizationCode(
        this.deps.egress,
        shop,
        app,
        code,
      );
    } catch (error) {
      if (!(error instanceof ShopifyOAuthError)) throw error;
      return { ok: false, code: 'EXCHANGE_FAILED' };
    }
    if (!scopesMatch(granted.scopes, SHOPIFY_SCOPES)) {
      // The token is dropped here: it is never stored.
      return { ok: false, code: 'SCOPE_MISMATCH' };
    }

    const token = tokenFromResponse(shop, granted, this.now());
    const persisted = await this.persist({
      supplierId: row.supplierId,
      userId: input.userId,
      shop,
      token,
    });
    if (!persisted.ok) return persisted;

    await this.deps.reconciliation.requestFullSync(
      persisted.sourceId,
      'SHOPIFY_CONNECTED',
    );
    const webhooksFailed = await this.subscribeWebhooks(
      shop,
      granted.accessToken,
      persisted.sourceId,
    );
    return {
      ok: true,
      sourceId: persisted.sourceId,
      supplierId: row.supplierId,
      shop,
      webhooksFailed,
    };
  }

  private async persist(input: {
    supplierId: string;
    userId: string;
    shop: string;
    token: Parameters<ShopifyCredentialService['saveToken']>[1];
  }): Promise<
    | { ok: true; sourceId: string }
    | { ok: false; code: 'SHOP_ALREADY_CONNECTED' }
  > {
    const { prisma, store, credentials } = this.deps;
    return store.withLock(`shopify.install:${input.shop}`, () =>
      prisma.$transaction(async (tx) => {
        if (await this.connectedElsewhere(tx, input.shop, input.supplierId)) {
          return {
            ok: false as const,
            code: 'SHOP_ALREADY_CONNECTED' as const,
          };
        }
        const supplier = await tx.supplier.findUniqueOrThrow({
          where: { id: input.supplierId },
          select: { status: true },
        });
        const now = this.now();
        const existing = await tx.source.findFirst({
          where: {
            supplierId: input.supplierId,
            kind: 'SHOPIFY',
            domain: input.shop,
          },
          select: { id: true, status: true },
          orderBy: { createdAt: 'desc' },
        });
        let sourceId: string;
        if (existing) {
          sourceId = existing.id;
          if (existing.status === 'REVOKED') {
            // Reconnecting a store that was disconnected or uninstalled.
            await tx.source.update({
              where: { id: sourceId },
              data: {
                status: initialSourceStatus('SHOPIFY', supplier.status),
                statusReason: null,
                statusChangedAt: now,
              },
            });
          }
        } else {
          const created = await tx.source.create({
            data: {
              supplierId: input.supplierId,
              name: `Shopify ${input.shop}`,
              kind: 'SHOPIFY',
              isPrivateIntegration: true,
              status: initialSourceStatus('SHOPIFY', supplier.status),
              statusChangedAt: now,
              domain: input.shop,
              syncPolicy: defaultSyncPolicy(
                'SHOPIFY',
              ) as unknown as Prisma.InputJsonObject,
            },
            select: { id: true },
          });
          sourceId = created.id;
        }
        await credentials.saveToken(sourceId, input.token, tx);
        await tx.auditEvent.create({
          data: {
            actorUserId: input.userId,
            action:
              existing !== null
                ? 'supplier.integration.reconnect'
                : 'supplier.integration.connect',
            result: 'success',
            targetType: 'source',
            targetId: sourceId,
            metadata: {
              supplierId: input.supplierId,
              kind: 'SHOPIFY',
              shop: input.shop,
              scopes: input.token.scopes,
              reconnected: existing !== null,
            },
          },
        });
        return { ok: true as const, sourceId };
      }),
    );
  }

  /** Another supplier already holds a live connection to this shop. */
  private async connectedElsewhere(
    db: PrismaClient | Prisma.TransactionClient,
    shop: string,
    supplierId: string,
  ): Promise<boolean> {
    const other = await db.source.findFirst({
      where: {
        kind: 'SHOPIFY',
        domain: shop,
        supplierId: { not: supplierId },
        status: { not: 'REVOKED' },
      },
      select: { id: true },
    });
    return other !== null;
  }

  /**
   * Subscribes the product, inventory and uninstall webhooks through the
   * GraphQL API. A failure is reported, not fatal: the daily reconciliation
   * keeps the data current, and the sync request is already queued.
   */
  private async subscribeWebhooks(
    shop: string,
    accessToken: string,
    sourceId: string,
  ): Promise<string[]> {
    const client = new ShopifyGraphqlClient(
      this.deps.egress,
      shop,
      accessToken,
      this.deps.graphql,
    );
    const failed: string[] = [];
    for (const topic of SHOPIFY_WEBHOOK_SUBSCRIPTIONS) {
      try {
        const data = await client.query<{
          webhookSubscriptionCreate: {
            userErrors: { message: string }[];
          } | null;
        }>(WEBHOOK_SUBSCRIBE_MUTATION, { topic, uri: this.webhookUri });
        const errors = data.webhookSubscriptionCreate?.userErrors ?? [];
        // "Address for this topic has already been taken": already subscribed.
        const real = errors.filter(
          (e) => !/already been taken/i.test(e.message),
        );
        if (real.length > 0) failed.push(topic);
      } catch {
        failed.push(topic);
      }
    }
    if (failed.length > 0) {
      this.logger.error(
        { sourceId, failedTopics: failed },
        'shopify webhook subscription failed',
      );
    }
    return failed;
  }
}
