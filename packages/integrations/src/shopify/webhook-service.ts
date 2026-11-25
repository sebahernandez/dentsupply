import { createHash } from 'node:crypto';
import { Prisma, type PrismaClient } from '@dentsupply/db';
import {
  noopLogger,
  type AuditLog,
  type LoggerPort,
  type SourceRegistryService,
  type StaffNotificationService,
} from '@dentsupply/catalog';
import { WEBHOOK_DELIVERY_TTL_MS } from './constants.js';
import type { ShopifyCredentialService } from './credentials.js';
import { parseShopDomain } from './domain.js';
import { verifyWebhookHmac } from './hmac.js';

export type WebhookOutcome =
  | 'ACCEPTED'
  | 'DUPLICATE'
  | 'STALE'
  | 'IGNORED'
  | 'REVOKED'
  | 'REDACTED'
  | 'ACKNOWLEDGED';

export type WebhookResult =
  /** HMAC missing, wrong or the shop unknown: nothing was processed. */
  { status: 401 } | { status: 200; outcome: WebhookOutcome; topic: string };

export interface WebhookInput {
  /** The body exactly as received (the HMAC is computed over these bytes). */
  rawBody: Buffer | undefined;
  headers: Record<string, string | string[] | undefined>;
}

export interface ShopifyWebhookDeps {
  prisma: PrismaClient;
  credentials: Pick<ShopifyCredentialService, 'getApp'>;
  registry: Pick<SourceRegistryService, 'systemTransition'>;
  notifier?: Pick<StaffNotificationService, 'notify'>;
  audit: AuditLog;
  now?: () => Date;
  logger?: LoggerPort;
}

const PRODUCT_TOPICS = new Set([
  'products/create',
  'products/update',
  'products/delete',
]);

const headerOf = (
  headers: WebhookInput['headers'],
  name: string,
): string | undefined => {
  const value = headers[name];
  const text = Array.isArray(value) ? value[0] : value;
  return typeof text === 'string' && text.trim() !== ''
    ? text.trim()
    : undefined;
};

/** `gid://shopify/<Type>/<numeric id>` from the id a payload carries. */
function gidOf(
  type: 'Product' | 'InventoryItem',
  value: unknown,
): string | null {
  if (typeof value === 'string' && value.startsWith(`gid://shopify/${type}/`)) {
    return value;
  }
  const id =
    typeof value === 'number' || typeof value === 'string' ? String(value) : '';
  return /^\d{1,20}$/.test(id) ? `gid://shopify/${type}/${id}` : null;
}

/**
 * Receiver of Shopify webhooks (HU-031). Nothing is processed before the
 * HMAC-SHA256 of the RAW body verifies against the client secret of the
 * supplier that owns the shop named in `X-Shopify-Shop-Domain` (headers are
 * untrusted until then). A verified delivery is then:
 *  - de-duplicated by its delivery id (`X-Shopify-Webhook-Id`), kept for a
 *    limited time;
 *  - for product and inventory topics, discarded when an event at or after
 *    its `X-Shopify-Triggered-At` was already accepted for that resource,
 *    and otherwise turned into a queued refresh of that product (the payload
 *    is a hint: the data is read from the API);
 *  - for uninstall and shop/redact, the end of the connection (token deleted,
 *    source REVOKED, publications NOT_CURRENT); the customer topics are
 *    acknowledged (no customer data is ever stored).
 * Delivery id, ordering marker and queued refresh are written in ONE
 * transaction, so a failure leaves nothing half-recorded and Shopify's retry
 * is processed.
 */
export class ShopifyWebhookService {
  private readonly now: () => Date;
  private readonly logger: LoggerPort;

  constructor(private readonly deps: ShopifyWebhookDeps) {
    this.now = deps.now ?? (() => new Date());
    this.logger = deps.logger ?? noopLogger;
  }

  async handle(input: WebhookInput): Promise<WebhookResult> {
    const { prisma } = this.deps;
    const shop = parseShopDomain(
      headerOf(input.headers, 'x-shopify-shop-domain'),
    );
    const signature = headerOf(input.headers, 'x-shopify-hmac-sha256');
    if (!shop || !signature || !input.rawBody) return { status: 401 };

    // The live connection first, then the newest historical one.
    const candidates = await prisma.source.findMany({
      where: { kind: 'SHOPIFY', domain: shop },
      select: { id: true, supplierId: true, status: true },
      orderBy: [{ updatedAt: 'desc' }],
      take: 5,
    });
    candidates.sort(
      (a, b) => Number(a.status === 'REVOKED') - Number(b.status === 'REVOKED'),
    );
    let source: (typeof candidates)[number] | null = null;
    for (const candidate of candidates) {
      const app = await this.deps.credentials.getApp(candidate.supplierId);
      if (
        app &&
        verifyWebhookHmac(input.rawBody, signature, app.clientSecret)
      ) {
        source = candidate;
        break;
      }
    }
    if (!source) return { status: 401 };

    const topic = (
      headerOf(input.headers, 'x-shopify-topic') ?? ''
    ).toLowerCase();
    const deliveryId =
      headerOf(input.headers, 'x-shopify-webhook-id') ??
      createHash('sha256').update(topic).update(input.rawBody).digest('hex');
    const triggered = headerOf(input.headers, 'x-shopify-triggered-at');
    const parsed = triggered ? new Date(triggered) : null;
    const triggeredAt =
      parsed && !Number.isNaN(parsed.getTime()) ? parsed : this.now();

    if (PRODUCT_TOPICS.has(topic) || topic === 'inventory_levels/update') {
      return this.handleResourceEvent({
        sourceId: source.id,
        sourceStatus: source.status,
        topic,
        deliveryId,
        triggeredAt,
        rawBody: input.rawBody,
      });
    }
    return this.handleLifecycleEvent({
      sourceId: source.id,
      supplierId: source.supplierId,
      shop,
      topic,
      deliveryId,
    });
  }

  /** Product and inventory events: ordering, then a queued refresh. */
  private async handleResourceEvent(event: {
    sourceId: string;
    sourceStatus: string;
    topic: string;
    deliveryId: string;
    triggeredAt: Date;
    rawBody: Buffer;
  }): Promise<WebhookResult> {
    const { topic } = event;
    let payload: Record<string, unknown> = {};
    try {
      payload = JSON.parse(event.rawBody.toString('utf8')) as Record<
        string,
        unknown
      >;
    } catch {
      // A signed body that is not JSON carries nothing to refresh.
    }
    const inventory = topic === 'inventory_levels/update';
    const resourceId = inventory
      ? gidOf('InventoryItem', payload.inventory_item_id)
      : gidOf('Product', payload.admin_graphql_api_id ?? payload.id);
    const kind = inventory ? 'INVENTORY_ITEM' : 'PRODUCT';

    return this.deps.prisma.$transaction(async (tx) => {
      const now = this.now();
      await tx.webhookDelivery.deleteMany({
        where: { expiresAt: { lt: now } },
      });
      const inserted = await this.recordDelivery(tx, event, now);
      if (!inserted) return { status: 200, outcome: 'DUPLICATE', topic };
      if (event.sourceStatus !== 'ACTIVE' || resourceId === null) {
        return { status: 200, outcome: 'IGNORED', topic };
      }
      const accepted = await tx.$queryRaw<{ ok: number }[]>(
        Prisma.sql`INSERT INTO "webhook_resource_markers"
            ("sourceId", "resourceKey", "lastTriggeredAt")
          VALUES (${event.sourceId}::uuid, ${`${kind}:${resourceId}`}, ${event.triggeredAt})
          ON CONFLICT ("sourceId", "resourceKey") DO UPDATE
            SET "lastTriggeredAt" = EXCLUDED."lastTriggeredAt"
            WHERE "webhook_resource_markers"."lastTriggeredAt" <= EXCLUDED."lastTriggeredAt"
          RETURNING 1 AS ok`,
      );
      // No row back: an event at or after this one was already accepted.
      if (accepted.length === 0)
        return { status: 200, outcome: 'STALE', topic };
      await tx.$executeRaw(
        Prisma.sql`INSERT INTO "shopify_refresh_requests"
            ("id", "sourceId", "kind", "resourceId", "triggeredAt")
          VALUES (gen_random_uuid(), ${event.sourceId}::uuid, ${kind}, ${resourceId}, ${event.triggeredAt})
          ON CONFLICT ("sourceId", "kind", "resourceId") WHERE "enqueuedAt" IS NULL DO NOTHING`,
      );
      return { status: 200, outcome: 'ACCEPTED', topic };
    });
  }

  /** Uninstall, shop/redact and the customer topics. */
  private async handleLifecycleEvent(event: {
    sourceId: string;
    supplierId: string;
    shop: string;
    topic: string;
    deliveryId: string;
  }): Promise<WebhookResult> {
    const { prisma } = this.deps;
    const { topic } = event;
    const now = this.now();
    const inserted = await this.recordDelivery(prisma, event, now);
    if (!inserted) return { status: 200, outcome: 'DUPLICATE', topic };
    try {
      switch (topic) {
        case 'app/uninstalled':
          await this.endConnection(event, 'APP_UNINSTALLED');
          return { status: 200, outcome: 'REVOKED', topic };
        case 'shop/redact':
          await this.endConnection(event, 'SHOP_REDACTED');
          await this.deleteConnectionData(event);
          await this.deps.audit.record({
            action: 'shopify.shop_redacted',
            result: 'success',
            targetType: 'source',
            targetId: event.sourceId,
            metadata: { shop: event.shop },
          });
          return { status: 200, outcome: 'REDACTED', topic };
        case 'customers/data_request':
        case 'customers/redact':
          // No customer data is ever requested or stored: only acknowledged.
          await this.deps.audit.record({
            action: `shopify.${topic.replace('/', '_')}`,
            result: 'acknowledged',
            targetType: 'source',
            targetId: event.sourceId,
            metadata: { shop: event.shop },
          });
          return { status: 200, outcome: 'ACKNOWLEDGED', topic };
        default:
          return { status: 200, outcome: 'IGNORED', topic };
      }
    } catch (error) {
      // Not processed: forget the delivery so Shopify's retry is not ignored.
      await prisma.webhookDelivery
        .deleteMany({
          where: { sourceId: event.sourceId, deliveryId: event.deliveryId },
        })
        .catch(() => undefined);
      throw error;
    }
  }

  /** Token deleted, source REVOKED, publications NOT_CURRENT (HU-041). */
  private async endConnection(
    event: { sourceId: string },
    reason: string,
  ): Promise<void> {
    const result = await this.deps.registry.systemTransition(event.sourceId, {
      to: 'REVOKED',
      reason,
      action: 'source.revoked',
      metadata: { via: 'webhook' },
    });
    // The staff learns of a revoked source (HU-036); a mail failure never
    // changes the outcome.
    if (result.changed && this.deps.notifier) {
      try {
        await this.deps.notifier.notify({
          sourceId: event.sourceId,
          reason: 'SOURCE_REVOKED',
        });
      } catch (error) {
        this.logger.error(
          { errorCode: error instanceof Error ? error.name : 'UnknownError' },
          'staff notification failed',
        );
      }
    }
  }

  /** What shop/redact removes besides the credentials: the connection data. */
  private async deleteConnectionData(event: {
    sourceId: string;
    supplierId: string;
    shop: string;
  }): Promise<void> {
    const { prisma } = this.deps;
    await prisma.$transaction([
      prisma.sourceCredential.deleteMany({
        where: { sourceId: event.sourceId },
      }),
      prisma.webhookResourceMarker.deleteMany({
        where: { sourceId: event.sourceId },
      }),
      prisma.shopifyRefreshRequest.deleteMany({
        where: { sourceId: event.sourceId },
      }),
      prisma.shopifyOAuthState.deleteMany({
        where: { supplierId: event.supplierId, shop: event.shop },
      }),
    ]);
  }

  /** True when the delivery id was new (false: already received). */
  private async recordDelivery(
    db: PrismaClient | Prisma.TransactionClient,
    event: { sourceId: string; topic: string; deliveryId: string },
    now: Date,
  ): Promise<boolean> {
    const inserted = await db.$executeRaw(
      Prisma.sql`INSERT INTO "webhook_deliveries"
          ("id", "sourceId", "deliveryId", "topic", "receivedAt", "expiresAt")
        VALUES (gen_random_uuid(), ${event.sourceId}::uuid, ${event.deliveryId}, ${event.topic},
          ${now}, ${new Date(now.getTime() + WEBHOOK_DELIVERY_TTL_MS)})
        ON CONFLICT ("sourceId", "deliveryId") DO NOTHING`,
    );
    return inserted === 1;
  }
}
