import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@dentsupply/db';
import {
  HOUR_MS,
  INCREMENTAL_SYNC_REASON,
  ManualSyncError,
  ManualSyncService,
  PRIVATE_RECONCILIATION_EVERY_HOURS,
  integrationHealth,
  type IntegrationHealth,
} from '@dentsupply/catalog';
import { ShopifyCredentialService } from '@dentsupply/integrations';
import {
  CLOCK,
  type Clock,
} from '../../clinics/application/ports/clock.port.js';
import { PRISMA } from '../../database.module.js';
import { apiError } from '../../identity/http/api-error.js';
import { notFound } from '../../suppliers/application/supplier-errors.js';
import { ShopifyIntegrationService } from './shopify-integration.service.js';
import { WooCommerceIntegrationService } from './woocommerce-integration.service.js';

/** WooCommerce keys are always read only (HU-032). */
const WOOCOMMERCE_SCOPES = ['read'];

export interface IntegrationDetailDto {
  id: string;
  platform: 'SHOPIFY' | 'WOOCOMMERCE';
  name: string;
  /** The shop or store domain. */
  shopDomain: string | null;
  status: string;
  health: IntegrationHealth;
  /** Scope names only: never a token, a key or a part of one. */
  grantedScopes: string[];
  lastSuccessfulSyncAt: string | null;
  lastAttemptAt: string | null;
  nextScheduledSyncAt: string | null;
  /** Shopify only: when the last webhook was received. */
  lastWebhookAt: string | null;
  /** When the credentials were saved; nothing else about them. */
  credentialsSavedAt: string | null;
}

/** Maps a manual sync refusal to its HTTP error (HU-054, HU-058). */
export function manualSyncHttpError(error: unknown): unknown {
  if (!(error instanceof ManualSyncError)) return error;
  switch (error.code) {
    case 'SOURCE_NOT_FOUND':
      return notFound();
    case 'SOURCE_NOT_ACTIVE':
      return apiError(
        HttpStatus.CONFLICT,
        'SOURCE_NOT_ACTIVE',
        'Solo se puede sincronizar una integración activa.',
      );
    case 'RATE_LIMITED':
      return apiError(
        HttpStatus.TOO_MANY_REQUESTS,
        'SYNC_RATE_LIMITED',
        'Ya se pidió una sincronización manual hace poco. Podrás volver a pedirla más tarde.',
        { allowedAt: error.allowedAt?.toISOString() ?? null },
      );
  }
}

/**
 * Private integrations of a supplier as its members see them (HU-054): one
 * health, the connection details without any secret, reconnect and "sync
 * now". Every query filters by the supplier of the authorized membership, so
 * another supplier's integration is a plain 404.
 */
@Injectable()
export class SupplierIntegrationsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(CLOCK) private readonly clock: Clock,
    @Inject(ShopifyCredentialService)
    private readonly shopifyCredentials: ShopifyCredentialService,
    @Inject(ShopifyIntegrationService)
    private readonly shopify: ShopifyIntegrationService,
    @Inject(WooCommerceIntegrationService)
    private readonly woocommerce: WooCommerceIntegrationService,
    @Inject(ManualSyncService) private readonly manualSync: ManualSyncService,
  ) {}

  async list(supplierId: string): Promise<IntegrationDetailDto[]> {
    const rows = await this.prisma.source.findMany({
      where: { supplierId, isPrivateIntegration: true },
      select: { id: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const details = [];
    for (const row of rows)
      details.push(await this.describe(supplierId, row.id));
    return details;
  }

  async detail(
    supplierId: string,
    sourceId: string,
  ): Promise<IntegrationDetailDto> {
    return this.describe(supplierId, sourceId);
  }

  private async describe(
    supplierId: string,
    sourceId: string,
  ): Promise<IntegrationDetailDto> {
    const source = await this.prisma.source.findFirst({
      where: { id: sourceId, supplierId, isPrivateIntegration: true },
      include: { credential: { select: { updatedAt: true } } },
    });
    if (
      !source ||
      (source.kind !== 'SHOPIFY' && source.kind !== 'WOOCOMMERCE')
    ) {
      throw notFound();
    }
    const now = this.clock.now();
    const [lastRun, lastSuccess, lastFull, lastRequest, webhook] =
      await Promise.all([
        this.prisma.syncRun.findFirst({
          where: { sourceId },
          orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
          select: { status: true, startedAt: true },
        }),
        this.prisma.syncRun.findFirst({
          where: { sourceId, status: 'COMPLETED' },
          orderBy: [{ finishedAt: 'desc' }, { id: 'desc' }],
          select: { finishedAt: true },
        }),
        this.prisma.syncRun.findFirst({
          where: { sourceId, scope: 'FULL' },
          orderBy: { startedAt: 'desc' },
          select: { startedAt: true },
        }),
        this.prisma.syncRequest.findFirst({
          where: { sourceId, reason: { not: INCREMENTAL_SYNC_REASON } },
          orderBy: { createdAt: 'desc' },
          select: { createdAt: true },
        }),
        source.kind === 'SHOPIFY'
          ? this.prisma.webhookDelivery.findFirst({
              where: { sourceId },
              orderBy: { receivedAt: 'desc' },
              select: { receivedAt: true },
            })
          : Promise.resolve(null),
      ]);
    // The latest FINISHED run decides the health: a RUNNING one proves nothing.
    const finished = await this.prisma.syncRun.findFirst({
      where: { sourceId, status: { not: 'RUNNING' } },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      select: { status: true },
    });
    const health = integrationHealth({
      sourceStatus: source.status,
      lastRunStatus: finished
        ? (finished.status as 'COMPLETED' | 'FAILED' | 'PARTIAL')
        : null,
      lastSuccessAt: lastSuccess?.finishedAt ?? null,
      connectedAt: source.createdAt,
      now,
    });

    let grantedScopes: string[] = [];
    if (source.credential) {
      try {
        grantedScopes =
          source.kind === 'SHOPIFY'
            ? ((await this.shopifyCredentials.grantedScopes(sourceId)) ?? [])
            : WOOCOMMERCE_SCOPES;
      } catch {
        // Credentials that cannot be read must not hide the rest of the
        // health (the integration then shows no scopes, never a secret).
        grantedScopes = [];
      }
    }
    // Next full reconciliation: 24 hours after the last one (or its request).
    const last = [lastFull?.startedAt, lastRequest?.createdAt]
      .filter((d): d is Date => d instanceof Date)
      .sort((a, b) => b.getTime() - a.getTime())[0];
    const nextScheduledSyncAt =
      source.status !== 'ACTIVE'
        ? null
        : last
          ? new Date(
              last.getTime() + PRIVATE_RECONCILIATION_EVERY_HOURS * HOUR_MS,
            )
          : now;
    return {
      id: source.id,
      platform: source.kind,
      name: source.name,
      shopDomain: source.domain,
      status: source.status,
      health,
      grantedScopes,
      lastSuccessfulSyncAt: lastSuccess?.finishedAt?.toISOString() ?? null,
      lastAttemptAt: lastRun?.startedAt.toISOString() ?? null,
      nextScheduledSyncAt: nextScheduledSyncAt?.toISOString() ?? null,
      lastWebhookAt: webhook?.receivedAt.toISOString() ?? null,
      credentialsSavedAt: source.credential?.updatedAt.toISOString() ?? null,
    };
  }

  /**
   * Starts the OAuth or wc-auth flow again on the SAME source (HU-054). The
   * callbacks replace the encrypted credentials, keep publications and history
   * and request a full reconciliation (the install services do all of it, so
   * nothing is duplicated here). Only a REVOKED integration needs it.
   */
  async reconnect(input: {
    supplierId: string;
    sourceId: string;
    userId: string;
    sessionId: string;
  }) {
    const source = await this.prisma.source.findFirst({
      where: {
        id: input.sourceId,
        supplierId: input.supplierId,
        isPrivateIntegration: true,
        kind: { in: ['SHOPIFY', 'WOOCOMMERCE'] },
      },
      select: { kind: true, domain: true, status: true },
    });
    if (!source?.domain) throw notFound();
    if (source.status !== 'REVOKED') {
      throw apiError(
        HttpStatus.CONFLICT,
        'NOT_REVOKED',
        'Solo se reconecta una integración que requiere reconexión.',
      );
    }
    if (source.kind === 'SHOPIFY') {
      return this.shopify.connect({
        supplierId: input.supplierId,
        userId: input.userId,
        sessionId: input.sessionId,
        shop: source.domain,
      });
    }
    return this.woocommerce.connect({
      supplierId: input.supplierId,
      userId: input.userId,
      sessionId: input.sessionId,
      storeUrl: `https://${source.domain}`,
    });
  }

  /** "Sync now": one per source per hour; a run in progress is returned. */
  async syncNow(input: {
    supplierId: string;
    sourceId: string;
    userId: string;
  }) {
    try {
      const result = await this.manualSync.request({
        sourceId: input.sourceId,
        supplierId: input.supplierId,
        actorUserId: input.userId,
        action: 'supplier.integration.sync',
        minIntervalMs: HOUR_MS,
      });
      return {
        outcome: result.outcome,
        ...('runId' in result ? { runId: result.runId } : {}),
        ...('requestId' in result ? { requestId: result.requestId } : {}),
        at: ('startedAt' in result
          ? result.startedAt
          : result.requestedAt
        ).toISOString(),
      };
    } catch (error) {
      throw manualSyncHttpError(error);
    }
  }
}
