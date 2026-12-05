import type { Prisma, PrismaClient } from '@dentsupply/db';
import {
  defaultSyncPolicy,
  initialSourceStatus,
  noopLogger,
  SyncError,
  type LoggerPort,
  type PrismaCatalogStore,
  type ReconciliationQueue,
} from '@dentsupply/catalog';
import { EgressError, type EgressClient } from '@dentsupply/egress';
import {
  CHECK_TIMEOUT_MS,
  WOOCOMMERCE_APP_NAME,
  WOOCOMMERCE_SCOPE,
} from './constants.js';
import {
  PrismaConnectionRepository,
  WooCommerceConnectionStore,
  userBindingOf,
} from './connection-store.js';
import type {
  StoredWooCommerceKeys,
  WooCommerceCredentialService,
} from './credentials.js';
import { WooRestClient } from './rest-client.js';
import { parseStoreUrl } from './store-url.js';

/** Why a connection did not start. Never carries details. */
export type WooCommerceStartFailure =
  | 'INVALID_STORE_URL'
  | 'STORE_UNREACHABLE'
  | 'STORE_REDIRECTS'
  | 'STORE_ALREADY_CONNECTED';

export class WooCommerceInstallError extends Error {
  constructor(readonly code: WooCommerceStartFailure) {
    super(code);
    this.name = 'WooCommerceInstallError';
  }
}

/**
 * Why a callback or a return did not end in a connection. Codes only: they
 * are stored, audited, shown to the merchant through the web copy and never
 * include a message, a key or a URL.
 */
export type WooCommerceFailure =
  | 'UNKNOWN_TOKEN'
  | 'TOKEN_EXPIRED'
  | 'TOKEN_USED'
  | 'DENIED'
  | 'PERMISSION_EXCESSIVE'
  | 'INVALID_KEYS'
  | 'KEYS_REJECTED'
  | 'STORE_URL_INVALID'
  | 'STORE_UNREACHABLE'
  | 'NOT_ALLOWED'
  | 'STORE_ALREADY_CONNECTED'
  | 'NOT_RECEIVED'
  | 'INTERNAL';

export type CallbackResult =
  | { ok: true; sourceId: string; supplierId: string }
  | { ok: false; code: WooCommerceFailure };

export type ReturnResult =
  { connected: true } | { connected: false; code: WooCommerceFailure };

export interface WooCommerceInstallDeps {
  prisma: PrismaClient;
  store: Pick<PrismaCatalogStore, 'withLock'>;
  credentials: WooCommerceCredentialService;
  egress: EgressClient;
  /** Where the full sync of a new connection is requested. */
  reconciliation: ReconciliationQueue;
  /**
   * Whether this member of the supplier may connect right now: OWNER or
   * MANAGER of an approved supplier with a subscription in force. Evaluated
   * again at the callback, not only when the flow starts.
   */
  authorize(supplierId: string, userId: string): Promise<boolean>;
  /** Public origin WooCommerce reaches the API on (callback and return). */
  apiPublicUrl: string;
  now?: () => Date;
  logger?: LoggerPort;
  checkTimeoutMs?: number;
}

const POLICY_ERRORS: ReadonlySet<string> = new Set([
  'INVALID_URL',
  'NOT_HTTPS',
  'URL_CREDENTIALS',
  'PORT_NOT_ALLOWED',
  'BLOCKED_ADDRESS',
  'REDIRECT_INVALID',
  'TOO_MANY_REDIRECTS',
]);

/** Keys as WooCommerce issues them: `ck_`/`cs_` plus a long token. */
const CONSUMER_KEY = /^ck_[A-Za-z0-9]{16,128}$/;
const CONSUMER_SECRET = /^cs_[A-Za-z0-9]{16,128}$/;

/**
 * The official WooCommerce authorization flow (`/wc-auth/v1/authorize`) with
 * read-only keys (HU-032).
 *
 * Start: the store URL must be an https site root and pass the SSRF policy
 * BEFORE the merchant is sent anywhere; a single-use token (15 minutes,
 * hashed, bound to supplier, user, session and registered origin) travels as
 * the flow's `user_id`.
 *
 * Callback (unauthenticated POST from the merchant's WordPress): the token is
 * burned atomically; the permission must be exactly `read`; the keys are
 * validated against the REGISTERED origin (never a URL from the payload) with
 * HTTP Basic over https; only then they are encrypted and stored. Whatever
 * fails leaves no key, no source and no secret in any log.
 */
export class WooCommerceInstallService {
  private readonly now: () => Date;
  private readonly logger: LoggerPort;
  private readonly tokens: WooCommerceConnectionStore;
  private readonly checkTimeoutMs: number;

  constructor(private readonly deps: WooCommerceInstallDeps) {
    this.now = deps.now ?? (() => new Date());
    this.logger = deps.logger ?? noopLogger;
    this.checkTimeoutMs = deps.checkTimeoutMs ?? CHECK_TIMEOUT_MS;
    this.tokens = new WooCommerceConnectionStore(
      new PrismaConnectionRepository(deps.prisma),
      this.now,
    );
  }

  private get base(): string {
    return this.deps.apiPublicUrl.replace(/\/+$/, '');
  }

  get callbackUrl(): string {
    return `${this.base}/integrations/woocommerce/callback`;
  }

  get returnUrl(): string {
    return `${this.base}/integrations/woocommerce/return`;
  }

  // ---- start ---------------------------------------------------------

  async start(input: {
    supplierId: string;
    userId: string;
    sessionId: string;
    storeUrl: unknown;
  }): Promise<{ authorizationUrl: string; expiresAt: Date }> {
    const parsed = parseStoreUrl(input.storeUrl);
    if (!parsed) throw new WooCommerceInstallError('INVALID_STORE_URL');
    if (
      await this.connectedElsewhere(
        this.deps.prisma,
        parsed.domain,
        input.supplierId,
      )
    ) {
      throw new WooCommerceInstallError('STORE_ALREADY_CONNECTED');
    }
    // The SSRF policy runs before the merchant is redirected: a store that
    // is not reachable under it is never offered to the merchant.
    await this.assertReachable(parsed.origin);
    const { token, expiresAt } = await this.tokens.issue({
      supplierId: input.supplierId,
      userId: input.userId,
      sessionId: input.sessionId,
      storeOrigin: parsed.origin,
    });
    const authorize = new URL(`${parsed.origin}/wc-auth/v1/authorize`);
    authorize.searchParams.set('app_name', WOOCOMMERCE_APP_NAME);
    authorize.searchParams.set('scope', WOOCOMMERCE_SCOPE);
    authorize.searchParams.set('user_id', token);
    authorize.searchParams.set('return_url', this.returnUrl);
    authorize.searchParams.set('callback_url', this.callbackUrl);
    return { authorizationUrl: authorize.toString(), expiresAt };
  }

  /** HEAD of the REST index through the egress client (SSRF policy included). */
  private async assertReachable(origin: string): Promise<void> {
    try {
      const response = await this.deps.egress.request({
        url: `${origin}/wp-json/`,
        method: 'HEAD',
        headers: { accept: 'application/json' },
        timeoutMs: this.checkTimeoutMs,
      });
      if (new URL(response.url).origin !== origin) {
        throw new WooCommerceInstallError('STORE_REDIRECTS');
      }
    } catch (error) {
      if (error instanceof WooCommerceInstallError) throw error;
      if (error instanceof EgressError && POLICY_ERRORS.has(error.code)) {
        throw new WooCommerceInstallError('INVALID_STORE_URL');
      }
      throw new WooCommerceInstallError('STORE_UNREACHABLE');
    }
  }

  // ---- callback ------------------------------------------------------

  /** Never throws for a rejected authorization; the caller answers 200. */
  async receiveCallback(body: unknown): Promise<CallbackResult> {
    const payload =
      body !== null && typeof body === 'object' && !Array.isArray(body)
        ? (body as Record<string, unknown>)
        : {};
    const rawToken =
      typeof payload.user_id === 'string'
        ? payload.user_id
        : typeof payload.user_id === 'number'
          ? String(payload.user_id)
          : null;

    // Unknown, expired or used tokens are discarded without touching anything.
    const checked = await this.tokens.check(rawToken);
    if (!checked.ok) return { ok: false, code: checked.code };
    const record = checked.record;
    // Exactly one of any number of concurrent callbacks burns the token.
    if (!(await this.tokens.claim(record))) {
      return { ok: false, code: 'TOKEN_USED' };
    }

    // The member behind the flow, once known (for the audit trail).
    let actorUserId: string | null = null;
    const fail = async (code: WooCommerceFailure): Promise<CallbackResult> => {
      await this.settle(record, code, actorUserId);
      return { ok: false, code };
    };
    try {
      // Write or read_write keys are rejected, before any request is made.
      if (payload.key_permissions !== 'read') {
        return await fail('PERMISSION_EXCESSIVE');
      }
      const consumerKey = payload.consumer_key;
      const consumerSecret = payload.consumer_secret;
      if (
        typeof consumerKey !== 'string' ||
        typeof consumerSecret !== 'string' ||
        !CONSUMER_KEY.test(consumerKey) ||
        !CONSUMER_SECRET.test(consumerSecret)
      ) {
        return await fail('INVALID_KEYS');
      }
      // The member that started the flow, found among the supplier's own
      // members by the hash the token is bound to, must still be allowed.
      const userId = await this.memberOf(record);
      actorUserId = userId;
      if (
        userId === null ||
        !(await this.deps.authorize(record.supplierId, userId))
      ) {
        return await fail('NOT_ALLOWED');
      }
      // The keys must work against the store registered when the flow started
      // (the payload carries no URL that is ever used).
      const keysCheck = await this.validateKeys(record.storeOrigin, {
        consumerKey,
        consumerSecret,
      });
      if (keysCheck !== 'OK') return await fail(keysCheck);

      const keys: StoredWooCommerceKeys = {
        origin: record.storeOrigin,
        consumerKey,
        consumerSecret,
        keyId:
          typeof payload.key_id === 'number' &&
          Number.isSafeInteger(payload.key_id)
            ? payload.key_id
            : null,
        permissions: 'read',
      };
      const persisted = await this.persist(record, userId, keys);
      if (!persisted.ok) return await fail(persisted.code);
      await this.tokens.finish(record, 'CONNECTED', persisted.sourceId);
      await this.deps.reconciliation.requestFullSync(
        persisted.sourceId,
        'WOOCOMMERCE_CONNECTED',
      );
      return {
        ok: true,
        sourceId: persisted.sourceId,
        supplierId: record.supplierId,
      };
    } catch (error) {
      // Error class only: an exception may carry what it was processing.
      this.logger.error(
        {
          errorCode: error instanceof Error ? error.name : 'UnknownError',
        },
        'woocommerce callback failed',
      );
      return fail('INTERNAL');
    }
  }

  /** Records the failed outcome and the audit event; never throws. */
  private async settle(
    record: { id: string; supplierId: string },
    code: WooCommerceFailure,
    actorUserId: string | null,
  ): Promise<void> {
    try {
      await this.deps.prisma.wooCommerceConnection.update({
        where: { id: record.id },
        data: { outcome: code },
      });
      await this.deps.prisma.auditEvent.create({
        data: {
          ...(actorUserId ? { actorUserId } : {}),
          action: 'supplier.integration.connect',
          result: 'failure',
          targetType: 'integration',
          metadata: {
            supplierId: record.supplierId,
            kind: 'WOOCOMMERCE',
            code,
          },
        },
      });
    } catch (error) {
      this.logger.error(
        { errorCode: error instanceof Error ? error.name : 'UnknownError' },
        'woocommerce connection outcome not recorded',
      );
    }
  }

  /** GET /products?per_page=1 with the new keys against the registered store. */
  private async validateKeys(
    origin: string,
    keys: { consumerKey: string; consumerSecret: string },
  ): Promise<
    'OK' | 'KEYS_REJECTED' | 'STORE_URL_INVALID' | 'STORE_UNREACHABLE'
  > {
    const client = new WooRestClient(
      this.deps.egress,
      origin,
      keys,
      this.checkTimeoutMs,
    );
    try {
      const response = await client.get('/products', { per_page: 1 });
      return Array.isArray(client.json<unknown>(response))
        ? 'OK'
        : 'STORE_UNREACHABLE';
    } catch (error) {
      if (error instanceof SyncError) {
        return error.reason === 'AUTH_REJECTED'
          ? 'KEYS_REJECTED'
          : 'STORE_UNREACHABLE';
      }
      if (error instanceof EgressError && POLICY_ERRORS.has(error.code)) {
        return 'STORE_URL_INVALID';
      }
      return 'STORE_UNREACHABLE';
    }
  }

  /** The supplier member the token's user hash belongs to, if any. */
  private async memberOf(record: {
    supplierId: string;
    userHash: string;
  }): Promise<string | null> {
    const members = await this.deps.prisma.supplierMembership.findMany({
      where: { supplierId: record.supplierId },
      select: { userId: true },
    });
    return (
      members.find((m) => userBindingOf(m.userId) === record.userHash)
        ?.userId ?? null
    );
  }

  private async persist(
    record: { supplierId: string; storeOrigin: string },
    userId: string,
    keys: StoredWooCommerceKeys,
  ): Promise<
    | { ok: true; sourceId: string }
    | { ok: false; code: 'STORE_ALREADY_CONNECTED' }
  > {
    const { prisma, store, credentials } = this.deps;
    const domain = new URL(record.storeOrigin).hostname;
    return store.withLock(`woocommerce.install:${domain}`, () =>
      prisma.$transaction(async (tx) => {
        if (await this.connectedElsewhere(tx, domain, record.supplierId)) {
          return {
            ok: false as const,
            code: 'STORE_ALREADY_CONNECTED' as const,
          };
        }
        const supplier = await tx.supplier.findUniqueOrThrow({
          where: { id: record.supplierId },
          select: { status: true },
        });
        const now = this.now();
        const existing = await tx.source.findFirst({
          where: {
            supplierId: record.supplierId,
            kind: 'WOOCOMMERCE',
            domain,
          },
          select: { id: true, status: true },
          orderBy: { createdAt: 'desc' },
        });
        let sourceId: string;
        if (existing) {
          sourceId = existing.id;
          if (existing.status === 'REVOKED') {
            // Reconnecting a store that was disconnected or revoked.
            await tx.source.update({
              where: { id: sourceId },
              data: {
                status: initialSourceStatus('WOOCOMMERCE', supplier.status),
                statusReason: null,
                statusChangedAt: now,
              },
            });
          }
        } else {
          const created = await tx.source.create({
            data: {
              supplierId: record.supplierId,
              name: `WooCommerce ${domain}`,
              kind: 'WOOCOMMERCE',
              isPrivateIntegration: true,
              status: initialSourceStatus('WOOCOMMERCE', supplier.status),
              statusChangedAt: now,
              domain,
              syncPolicy: defaultSyncPolicy(
                'WOOCOMMERCE',
              ) as unknown as Prisma.InputJsonObject,
            },
            select: { id: true },
          });
          sourceId = created.id;
        }
        await credentials.saveKeys(sourceId, keys, tx);
        await tx.auditEvent.create({
          data: {
            actorUserId: userId,
            action:
              existing !== null
                ? 'supplier.integration.reconnect'
                : 'supplier.integration.connect',
            result: 'success',
            targetType: 'source',
            targetId: sourceId,
            // Never the keys: only what the merchant granted.
            metadata: {
              supplierId: record.supplierId,
              kind: 'WOOCOMMERCE',
              store: domain,
              permissions: 'read',
              reconnected: existing !== null,
            },
          },
        });
        return { ok: true as const, sourceId };
      }),
    );
  }

  /** Another supplier already holds a live connection to this store. */
  private async connectedElsewhere(
    db: PrismaClient | Prisma.TransactionClient,
    domain: string,
    supplierId: string,
  ): Promise<boolean> {
    const other = await db.source.findFirst({
      where: {
        kind: 'WOOCOMMERCE',
        domain,
        supplierId: { not: supplierId },
        status: { not: 'REVOKED' },
      },
      select: { id: true },
    });
    return other !== null;
  }

  // ---- return --------------------------------------------------------

  /**
   * Where the merchant's browser lands after WooCommerce (`return_url`, with
   * `success` and `user_id` appended). Only the user and the session that
   * started the flow learn the outcome; a denied authorization burns the
   * token so it cannot be used later.
   */
  async outcomeForBrowser(input: {
    token: unknown;
    success: boolean;
    userId: string;
    sessionId: string;
  }): Promise<ReturnResult> {
    const record = await this.tokens.forBrowser(input.token, input);
    if (!record) return { connected: false, code: 'UNKNOWN_TOKEN' };
    if (!input.success) {
      if (!record.usedAt && (await this.tokens.claim(record))) {
        await this.tokens.finish(record, 'DENIED');
      }
      return { connected: false, code: 'DENIED' };
    }
    if (record.outcome === 'CONNECTED') return { connected: true };
    if (record.outcome) {
      return { connected: false, code: record.outcome as WooCommerceFailure };
    }
    // WooCommerce sends the keys before it redirects: nothing yet means the
    // callback never arrived (or is still being validated).
    return { connected: false, code: 'NOT_RECEIVED' };
  }
}
