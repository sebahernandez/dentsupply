import type { PrismaClient } from '@dentsupply/db';
import {
  MAX_SYNC_ATTEMPTS,
  permanentFailureTransition,
  shouldRetry,
  type ClassifiedFailure,
} from '../domain/sync-errors.js';
import {
  ACCESS_BLOCKS_BEFORE_PAUSE,
  DEFAULT_PRODUCT_PATHS,
  accessBlockNotBefore,
  evaluateSyncGate,
  publicRequestIntervalMs,
  readSyncPolicy,
  type SkipReason,
} from '../domain/sync-policy.js';
import type { SourceInfo, SyncRunScope } from '../domain/types.js';
import type { StaffNotificationReason } from '../subscriptions/staff-mail.js';
import type { PrismaCatalogStore } from '../infrastructure/prisma-catalog-store.js';
import type { ConnectorRegistry } from './connectors.js';
import {
  SourceNotFoundError,
  type IngestionService,
  type SyncResolution,
  type SyncRunSummary,
} from './ingestion-service.js';
import {
  noopLogger,
  systemClock,
  type AuditLog,
  type Clock,
  type LoggerPort,
  type PublicationFeed,
  type RobotsPolicyPort,
} from './ports.js';
import type { SourceRegistryService } from './source-registry-service.js';
import type { StaffNotificationService } from './staff-notification-service.js';
import type { SupplierNotificationService } from './supplier-notification-service.js';

/** Reasons of the executor itself (the pure gate has its own, SkipReason). */
type ExtraSkipReason = 'ROBOTS_NOT_CHECKED' | (string & {});

export interface ExecuteRequest {
  sourceId: string;
  /** 1-based attempt of the BullMQ job (HU-036). */
  attempt?: number;
  maxAttempts?: number;
  /** A feed decided by the caller (FILE_IMPORT); otherwise the connector's. */
  feed?: PublicationFeed;
  /**
   * PRODUCT for a webhook refresh of some items (HU-031); INCREMENTAL for the
   * hourly read of a store without webhooks (HU-032); default FULL.
   */
  scope?: SyncRunScope;
}

export type ExecutionOutcome =
  | { status: 'COMPLETED' | 'PARTIAL'; summary: SyncRunSummary }
  | {
      status: 'SKIPPED';
      sourceId: string;
      reason: SkipReason | ExtraSkipReason;
    }
  | {
      /** A transient failure with attempts left: the queue must retry. */
      status: 'RETRY';
      summary: SyncRunSummary;
      failure: ClassifiedFailure;
    }
  | {
      /** Terminal: permanent, unknown, or the attempts ran out. */
      status: 'FAILED';
      summary: SyncRunSummary;
      failure: ClassifiedFailure;
      exhausted: boolean;
      /** The state the source was moved to, when the failure changed it. */
      sourceStatus: 'REVOKED' | 'PAUSED' | null;
    };

export interface SyncExecutorDeps {
  prisma: PrismaClient;
  store: PrismaCatalogStore;
  ingestion: IngestionService;
  registry: SourceRegistryService;
  notifier: StaffNotificationService;
  /** Tells the supplier OWNERs when their store revokes the integration. */
  supplierNotifier?: Pick<
    SupplierNotificationService,
    'notifyIntegrationRevoked'
  >;
  connectors: ConnectorRegistry;
  /** Required to sync PUBLIC sources whose basis is terms of use + robots.txt. */
  robots?: RobotsPolicyPort;
  audit: AuditLog;
  clock?: Clock;
  logger?: LoggerPort;
}

/**
 * Orchestrates one attempt of a sync (HU-030, HU-036). It decides whether the
 * sync may run (source state, evidence, 24 hour limit, robots.txt), runs it
 * through the ingestion service (serialized per source) and turns a failure
 * into what the queue must do: retry a transient error with attempts left, or
 * stop. Permanent failures change the source's state; exhausted retries and
 * pauses notify the staff.
 */
export class SyncExecutor {
  private readonly clock: Clock;
  private readonly logger: LoggerPort;

  constructor(private readonly deps: SyncExecutorDeps) {
    this.clock = deps.clock ?? systemClock;
    this.logger = deps.logger ?? noopLogger;
  }

  async execute(request: ExecuteRequest): Promise<ExecutionOutcome> {
    const attempt = request.attempt ?? 1;
    const maxAttempts = request.maxAttempts ?? MAX_SYNC_ATTEMPTS;
    const known = await this.deps.store.getSource(request.sourceId);
    if (!known) throw new SourceNotFoundError(request.sourceId);

    const connector = request.feed
      ? null
      : (this.deps.connectors.get(known.kind) ?? null);
    if (!request.feed && !connector) {
      return {
        status: 'SKIPPED',
        sourceId: request.sourceId,
        reason: 'NO_CONNECTOR',
      };
    }

    const outcome = await this.deps.ingestion.execute(
      request.sourceId,
      (source) =>
        this.decide(
          source,
          attempt,
          request.feed,
          connector,
          request.scope ?? 'FULL',
        ),
      { attempt, ...(request.scope ? { scope: request.scope } : {}) },
    );
    if (outcome.status === 'SKIPPED') return outcome;
    if (outcome.status !== 'FAILED') {
      if (outcome.stop) await this.afterAccessStop(known, outcome);
      return { status: outcome.status, summary: outcome };
    }
    return this.afterFailure(known, outcome, attempt, maxAttempts);
  }

  /** The gate: runs inside the per-source lock, before any network call. */
  private async decide(
    source: SourceInfo,
    attempt: number,
    explicitFeed: PublicationFeed | undefined,
    connector: ReturnType<ConnectorRegistry['get']> | null,
    scope: SyncRunScope,
  ): Promise<SyncResolution> {
    const { prisma, registry } = this.deps;
    const now = this.clock.now();
    const evidence =
      source.kind === 'PUBLIC'
        ? await prisma.sourcePermissionEvidence.findFirst({
            where: { sourceId: source.id },
            orderBy: [{ verifiedAt: 'desc' }, { createdAt: 'desc' }],
            select: { basis: true, verifiedAt: true },
          })
        : null;
    const lastRun = await prisma.syncRun.findFirst({
      where: { sourceId: source.id },
      orderBy: { startedAt: 'desc' },
      select: { startedAt: true },
    });
    const pending =
      source.kind === 'PUBLIC'
        ? await prisma.source.findUnique({
            where: { id: source.id },
            select: { syncNotBefore: true },
          })
        : null;
    const gate = evaluateSyncGate({
      kind: source.kind,
      status: source.status,
      evidence,
      lastRunStartedAt: lastRun?.startedAt ?? null,
      attempt,
      notBefore: pending?.syncNotBefore ?? null,
      now,
    });
    if (!gate.run) {
      if (gate.transitionTo) {
        await registry.systemTransition(source.id, {
          to: gate.transitionTo.status,
          reason: gate.transitionTo.reason,
          action: 'source.verification_expired',
        });
      }
      return { run: false, reason: gate.reason };
    }

    let crawlDelayMs: number | null = null;
    if (source.kind === 'PUBLIC' && evidence?.basis === 'TERMS_AND_ROBOTS') {
      const { robots } = this.deps;
      const row = await prisma.source.findUnique({
        where: { id: source.id },
        select: { syncPolicy: true },
      });
      const policy = readSyncPolicy(row?.syncPolicy);
      if (!robots || !source.domain) {
        // Fail closed: without the check a public source must not sync.
        return { run: false, reason: 'ROBOTS_NOT_CHECKED' };
      }
      // Throws when robots.txt cannot be read now: the run is recorded as a
      // transient failure and retried, and nothing is crawled meanwhile.
      const decision = await robots.check({
        domain: source.domain,
        productPaths: policy.productPaths ?? DEFAULT_PRODUCT_PATHS,
      });
      if (!decision.allowed) {
        await registry.systemTransition(source.id, {
          to: 'PAUSED',
          reason: 'ROBOTS_DISALLOWED',
          action: 'source.robots_paused',
          metadata: { blockedPaths: decision.blockedPaths },
        });
        await this.notify(source.id, 'ROBOTS_DISALLOWED');
        return { run: false, reason: 'ROBOTS_DISALLOWED' };
      }
      crawlDelayMs = decision.crawlDelayMs;
    }

    if (explicitFeed) return { run: true, feed: explicitFeed };
    if (!connector) return { run: false, reason: 'NO_CONNECTOR' };
    const feed = await connector.createFeed(source, {
      attempt,
      scope,
      crawlDelayMs,
      minRequestIntervalMs:
        source.kind === 'PUBLIC' ? publicRequestIntervalMs(crawlDelayMs) : 0,
    });
    return { run: true, feed };
  }

  /**
   * A public run the site stopped with an access control (HU-033). Its
   * Retry-After defers the next run; two such runs in a row pause the source
   * and warn the staff. A run that was not stopped (a success included) is
   * what breaks the streak, so there is no counter to reset.
   */
  private async afterAccessStop(
    source: SourceInfo,
    summary: SyncRunSummary,
  ): Promise<void> {
    const { prisma, registry } = this.deps;
    const run = await prisma.syncRun.findUnique({
      where: { id: summary.runId },
      select: { startedAt: true },
    });
    await prisma.source.update({
      where: { id: source.id },
      data: {
        syncNotBefore: run
          ? accessBlockNotBefore(
              run.startedAt,
              summary.stop?.retryAfterMs ?? null,
            )
          : null,
      },
    });
    const recent = await prisma.syncRun.findMany({
      where: { sourceId: source.id, scope: 'FULL' },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      take: ACCESS_BLOCKS_BEFORE_PAUSE,
      select: { stopReason: true },
    });
    const repeated =
      recent.length === ACCESS_BLOCKS_BEFORE_PAUSE &&
      recent.every((r) => r.stopReason !== null);
    if (!repeated) return;
    const { changed } = await registry.systemTransition(source.id, {
      to: 'PAUSED',
      reason: 'ACCESS_CONTROL_REPEATED',
      action: 'source.access_blocked_paused',
      metadata: { runId: summary.runId, stopReason: summary.stop?.code },
    });
    if (changed) await this.notify(source.id, 'ACCESS_BLOCKED');
  }

  private async afterFailure(
    source: SourceInfo,
    summary: SyncRunSummary,
    attempt: number,
    maxAttempts: number,
  ): Promise<ExecutionOutcome> {
    const failure = summary.failure ?? {
      code: summary.errorCode ?? 'UnknownError',
      kind: 'UNKNOWN' as const,
      reason: null,
      retryAfterMs: null,
      httpStatus: null,
    };
    if (shouldRetry(failure, attempt, maxAttempts)) {
      return { status: 'RETRY', summary, failure };
    }

    let sourceStatus: 'REVOKED' | 'PAUSED' | null = null;
    let reason: StaffNotificationReason = 'SYNC_FAILED';
    if (failure.kind === 'TRANSIENT') {
      // Attempts exhausted: the run stays FAILED and nothing was marked
      // missing (only a complete run does that).
      reason = 'RETRIES_EXHAUSTED';
    } else {
      const transition = permanentFailureTransition(
        source.kind,
        source.isPrivateIntegration,
        failure,
      );
      if (transition) {
        const { changed } = await this.deps.registry.systemTransition(
          source.id,
          {
            to: transition.to,
            reason: transition.reason,
            action:
              transition.to === 'REVOKED'
                ? 'source.revoked'
                : 'source.paused_by_failure',
            metadata: { errorCode: failure.code, runId: summary.runId },
          },
        );
        if (changed && transition.to === 'REVOKED') {
          await this.notifySupplier(source.id);
        }
        sourceStatus = transition.to;
        reason =
          transition.to === 'REVOKED' ? 'SOURCE_REVOKED' : 'SOURCE_BLOCKED';
      }
    }
    await this.notify(source.id, reason);
    return {
      status: 'FAILED',
      summary,
      failure,
      exhausted: failure.kind === 'TRANSIENT',
      sourceStatus,
    };
  }

  /** A failed email to the supplier never changes the outcome either. */
  private async notifySupplier(sourceId: string): Promise<void> {
    if (!this.deps.supplierNotifier) return;
    try {
      await this.deps.supplierNotifier.notifyIntegrationRevoked(sourceId);
    } catch (error) {
      this.logger.error(
        {
          sourceId,
          errorCode: error instanceof Error ? error.name : 'UnknownError',
        },
        'supplier notification failed',
      );
    }
  }

  /** A failed notification never changes the outcome of the sync. */
  private async notify(
    sourceId: string,
    reason: StaffNotificationReason,
  ): Promise<void> {
    try {
      await this.deps.notifier.notify({ sourceId, reason });
    } catch (error) {
      this.logger.error(
        {
          sourceId,
          reason,
          errorCode: error instanceof Error ? error.name : 'UnknownError',
        },
        'staff notification failed',
      );
    }
  }
}
