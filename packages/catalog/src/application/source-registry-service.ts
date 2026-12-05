import { Prisma, type PrismaClient } from '@dentsupply/db';
import { createHash } from 'node:crypto';
import { normalizeSiteUrl } from '../domain/public-url.js';
import {
  InvalidSourceDomainError,
  normalizeSourceDomain,
} from '../domain/source-domain.js';
import {
  EVIDENCE_MAX_AGE_DAYS,
  defaultSyncPolicy,
  evidenceExpiresAt,
  initialSourceStatus,
  isEvidenceExpired,
  readSyncPolicy,
  type SyncPolicy,
} from '../domain/sync-policy.js';
import type {
  PermissionBasis,
  SourceKind,
  SourceStatus,
} from '../domain/types.js';
import type { PrismaCatalogStore } from '../infrastructure/prisma-catalog-store.js';
import type { ReconciliationQueue } from '../subscriptions/sync-request-outbox.js';
import {
  noopLogger,
  systemClock,
  type Clock,
  type LoggerPort,
} from './ports.js';

export type SourceRegistryErrorCode =
  | 'SUPPLIER_NOT_FOUND'
  | 'SOURCE_NOT_FOUND'
  | 'INVALID_DOMAIN'
  | 'INVALID_INPUT'
  | 'DOMAIN_ALREADY_REGISTERED'
  | 'NOT_PUBLIC_SOURCE'
  | 'INVALID_STATE'
  | 'REASON_REQUIRED'
  | 'EVIDENCE_REQUIRED'
  | 'EVIDENCE_IN_FUTURE'
  | 'EVIDENCE_TOO_OLD'
  | 'INVALID_URL'
  | 'TOO_MANY_URLS';

export class SourceRegistryError extends Error {
  constructor(
    readonly code: SourceRegistryErrorCode,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'SourceRegistryError';
  }
}

export const SOURCE_KINDS: readonly SourceKind[] = [
  'SHOPIFY',
  'WOOCOMMERCE',
  'PUBLIC',
  'FILE_IMPORT',
];
export const PERMISSION_BASES: readonly PermissionBasis[] = [
  'WRITTEN_PERMISSION',
  'TERMS_AND_ROBOTS',
];

export interface RegisterSourceInput {
  supplierId: string;
  name: string;
  kind: SourceKind;
  /** An https URL; only its host is kept. */
  domain: string;
  /** Public sources: the paths robots.txt must allow (default `/`). */
  productPaths?: string[];
}

export interface RecordEvidenceInput {
  basis: PermissionBasis;
  /** Free text or URL of the evidence (never a secret). */
  reference: string;
  /** When the person verified it; defaults to now. */
  verifiedAt?: Date;
}

export interface SourceEvidenceView {
  id: string;
  basis: PermissionBasis;
  reference: string;
  verifiedAt: string;
  verifiedBy: { id: string; name: string } | null;
}

export interface SourceRunView {
  id: string;
  status: string;
  scope: string;
  attempt: number;
  itemsSeen: number;
  missing: number;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
  created: number;
  updated: number;
  unchanged: number;
  invalid: number;
  errors: number;
  errorCodes: Record<string, number>;
  errorCode: string | null;
  failureKind: string | null;
  /** Access control that stopped a public run on purpose (HU-033). */
  stopReason: string | null;
  /** Counters of a public run (discovered, requested, skipped...). */
  details: Record<string, number | boolean> | null;
}

export interface SourceView {
  id: string;
  supplier: { id: string; name: string };
  name: string;
  kind: SourceKind;
  isPrivateIntegration: boolean;
  status: SourceStatus;
  statusReason: string | null;
  statusChangedAt: string | null;
  domain: string | null;
  syncPolicy: SyncPolicy;
  createdAt: string;
}

export interface SourceDetailView extends SourceView {
  /** Newest first; the first one is the evidence in force. */
  evidence: SourceEvidenceView[];
  /** When the terms-of-use evidence must be verified again (90 days). */
  evidenceExpiresAt: string | null;
  recentRuns: SourceRunView[];
  /** Whether credentials are stored (never their content). */
  hasCredential: boolean;
  /** Public sources: how many URLs the staff registered (0 = use the sitemap). */
  urlListCount: number | null;
  /** No sync starts before this instant (a site's Retry-After, HU-033). */
  syncNotBefore: string | null;
}

const DAY_MS = 24 * 3_600_000;
/** Most URLs of a staff list: the same bound as the pages of one run (HU-033). */
export const MAX_PUBLIC_URL_LIST = 5000;
const MAX_REASON = 500;
const MAX_REFERENCE = 2000;

function toRunView(run: {
  id: string;
  status: string;
  attempt: number;
  scope: string;
  startedAt: Date;
  finishedAt: Date | null;
  durationMs: number | null;
  itemsSeen: number;
  created: number;
  updated: number;
  unchanged: number;
  invalid: number;
  missing: number;
  errors: number;
  errorCodes: unknown;
  errorCode: string | null;
  failureKind: string | null;
  stopReason: string | null;
  details: unknown;
}): SourceRunView {
  return {
    id: run.id,
    status: run.status,
    scope: run.scope,
    attempt: run.attempt,
    startedAt: run.startedAt.toISOString(),
    finishedAt: run.finishedAt?.toISOString() ?? null,
    durationMs: run.durationMs,
    itemsSeen: run.itemsSeen,
    created: run.created,
    updated: run.updated,
    unchanged: run.unchanged,
    invalid: run.invalid,
    missing: run.missing,
    errors: run.errors,
    errorCodes: run.errorCodes as Record<string, number>,
    errorCode: run.errorCode,
    failureKind: run.failureKind,
    stopReason: run.stopReason,
    details: (run.details as Record<string, number | boolean> | null) ?? null,
  };
}

const isUnique = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError &&
  error.code === 'P2002';

function reasonOf(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (text.length < 3 || text.length > MAX_REASON) {
    throw new SourceRegistryError('REASON_REQUIRED');
  }
  return text;
}

export interface SourceRegistryDeps {
  prisma: PrismaClient;
  store: PrismaCatalogStore;
  /**
   * Where the full reconciliation of a resumed private integration is
   * requested (HU-058). Without it a resume only changes the state.
   */
  reconciliation?: ReconciliationQueue;
  clock?: Clock;
  logger?: LoggerPort;
}

/** A change of state driven by the system, not by a person. */
export interface SystemTransition {
  to: 'PAUSED' | 'PENDING_VERIFICATION' | 'REVOKED';
  reason: string;
  /** Audit action, for example `source.robots_paused`. */
  action: string;
  metadata?: Record<string, unknown>;
}

/**
 * Registry of sources (HU-030). Every change of state is audited with who made
 * it (a PLATFORM_ADMIN, or the system with its reason) in the same
 * transaction as the change. Only PUBLIC sources need permission evidence, and
 * a PUBLIC source never syncs before a person verified it.
 */
export class SourceRegistryService {
  private readonly prisma: PrismaClient;
  private readonly store: PrismaCatalogStore;
  private readonly clock: Clock;
  private readonly logger: LoggerPort;
  private readonly reconciliation: ReconciliationQueue | undefined;

  constructor(deps: SourceRegistryDeps) {
    this.reconciliation = deps.reconciliation;
    this.prisma = deps.prisma;
    this.store = deps.store;
    this.clock = deps.clock ?? systemClock;
    this.logger = deps.logger ?? noopLogger;
  }

  // ---- queries --------------------------------------------------------

  async list(
    filter: {
      status?: SourceStatus;
      kind?: SourceKind;
      supplierId?: string;
    } = {},
  ): Promise<SourceView[]> {
    const rows = await this.prisma.source.findMany({
      where: {
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.kind ? { kind: filter.kind } : {}),
        ...(filter.supplierId ? { supplierId: filter.supplierId } : {}),
      },
      include: { supplier: { select: { id: true, name: true } } },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    return rows.map((row) => this.toView(row));
  }

  async detail(sourceId: string): Promise<SourceDetailView> {
    const row = await this.prisma.source.findUnique({
      where: { id: sourceId },
      include: {
        supplier: { select: { id: true, name: true } },
        credential: { select: { id: true } },
        permissionEvidence: {
          orderBy: [{ verifiedAt: 'desc' }, { createdAt: 'desc' }],
          include: { verifiedBy: { select: { id: true, name: true } } },
        },
        syncRuns: { orderBy: { startedAt: 'desc' }, take: 10 },
        _count: { select: { publicUrls: true } },
      },
    });
    if (!row) throw new SourceRegistryError('SOURCE_NOT_FOUND');
    const current = row.permissionEvidence[0];
    return {
      ...this.toView(row),
      evidence: row.permissionEvidence.map((e) => ({
        id: e.id,
        basis: e.basis,
        reference: e.reference,
        verifiedAt: e.verifiedAt.toISOString(),
        verifiedBy: e.verifiedBy,
      })),
      evidenceExpiresAt: current
        ? (evidenceExpiresAt(current)?.toISOString() ?? null)
        : null,
      recentRuns: row.syncRuns.map(toRunView),
      hasCredential: row.credential !== null,
      urlListCount: row.kind === 'PUBLIC' ? row._count.publicUrls : null,
      syncNotBefore: row.syncNotBefore?.toISOString() ?? null,
    };
  }

  /**
   * Run history of one source (HU-058, HU-036), newest first: status,
   * duration, attempts, counts and error codes. Never secrets or content.
   */
  async runs(sourceId: string, limit = 50): Promise<SourceRunView[]> {
    const source = await this.prisma.source.findUnique({
      where: { id: sourceId },
      select: { id: true },
    });
    if (!source) throw new SourceRegistryError('SOURCE_NOT_FOUND');
    const rows = await this.prisma.syncRun.findMany({
      where: { sourceId },
      orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
      take: Math.min(Math.max(limit, 1), 200),
    });
    return rows.map(toRunView);
  }

  // ---- registration (HU-030) -----------------------------------------

  async register(
    actorUserId: string,
    input: RegisterSourceInput,
  ): Promise<SourceDetailView> {
    const name = input.name?.trim();
    if (!name || name.length > 120 || !SOURCE_KINDS.includes(input.kind)) {
      throw new SourceRegistryError('INVALID_INPUT');
    }
    let domain: string;
    try {
      domain = normalizeSourceDomain(input.domain);
    } catch (error) {
      if (error instanceof InvalidSourceDomainError) {
        throw new SourceRegistryError('INVALID_DOMAIN', error.code);
      }
      throw error;
    }
    const paths = (input.productPaths ?? []).map((p) => p.trim());
    if (paths.some((p) => !p.startsWith('/') || p.length > 200)) {
      throw new SourceRegistryError('INVALID_INPUT', 'productPaths');
    }
    const supplier = await this.prisma.supplier.findUnique({
      where: { id: input.supplierId },
      select: { id: true, status: true },
    });
    if (!supplier) throw new SourceRegistryError('SUPPLIER_NOT_FOUND');

    const status = initialSourceStatus(input.kind, supplier.status);
    const now = this.clock.now();
    try {
      const created = await this.prisma.$transaction(async (tx) => {
        const source = await tx.source.create({
          data: {
            supplierId: supplier.id,
            name,
            kind: input.kind,
            isPrivateIntegration:
              input.kind === 'SHOPIFY' || input.kind === 'WOOCOMMERCE',
            status,
            statusChangedAt: now,
            domain,
            syncPolicy: defaultSyncPolicy(
              input.kind,
              paths.length > 0 ? paths : undefined,
            ) as unknown as Prisma.InputJsonObject,
          },
          select: { id: true },
        });
        await tx.auditEvent.create({
          data: {
            actorUserId,
            action: 'source.registered',
            result: 'success',
            targetType: 'source',
            targetId: source.id,
            metadata: {
              supplierId: supplier.id,
              kind: input.kind,
              domain,
              status,
            },
          },
        });
        return source;
      });
      return await this.detail(created.id);
    } catch (error) {
      if (isUnique(error)) {
        throw new SourceRegistryError('DOMAIN_ALREADY_REGISTERED');
      }
      throw error;
    }
  }

  /**
   * Records the evidence of a PUBLIC source and activates it (HU-030). On a
   * source that is already ACTIVE it renews the evidence (re-verification).
   */
  async recordEvidence(
    actorUserId: string,
    sourceId: string,
    input: RecordEvidenceInput,
  ): Promise<SourceDetailView> {
    const reference = input.reference?.trim() ?? '';
    if (
      !PERMISSION_BASES.includes(input.basis) ||
      reference.length < 3 ||
      reference.length > MAX_REFERENCE
    ) {
      throw new SourceRegistryError('INVALID_INPUT');
    }
    const now = this.clock.now();
    const verifiedAt = input.verifiedAt ?? now;
    if (verifiedAt.getTime() > now.getTime() + 60_000) {
      throw new SourceRegistryError('EVIDENCE_IN_FUTURE');
    }
    if (
      input.basis === 'TERMS_AND_ROBOTS' &&
      isEvidenceExpired({ basis: input.basis, verifiedAt }, now)
    ) {
      throw new SourceRegistryError(
        'EVIDENCE_TOO_OLD',
        `Terms-of-use evidence must have been verified within ${EVIDENCE_MAX_AGE_DAYS} days`,
      );
    }
    await this.store.withLock(`source.registry:${sourceId}`, async () => {
      await this.prisma.$transaction(async (tx) => {
        const source = await tx.source.findUnique({
          where: { id: sourceId },
          select: { kind: true, status: true },
        });
        if (!source) throw new SourceRegistryError('SOURCE_NOT_FOUND');
        if (source.kind !== 'PUBLIC') {
          throw new SourceRegistryError('NOT_PUBLIC_SOURCE');
        }
        // A REVOKED public source is enabled again only by a new verification
        // (HU-058).
        if (
          source.status !== 'PENDING_VERIFICATION' &&
          source.status !== 'ACTIVE' &&
          source.status !== 'REVOKED'
        ) {
          throw new SourceRegistryError('INVALID_STATE');
        }
        const evidence = await tx.sourcePermissionEvidence.create({
          data: {
            sourceId,
            basis: input.basis,
            reference,
            verifiedAt,
            verifiedById: actorUserId,
          },
          select: { id: true },
        });
        const activating = source.status !== 'ACTIVE';
        if (activating) {
          await tx.source.update({
            where: { id: sourceId },
            data: {
              status: 'ACTIVE',
              statusReason: null,
              statusChangedAt: now,
            },
          });
        }
        await tx.auditEvent.create({
          data: {
            actorUserId,
            action: activating ? 'source.activated' : 'source.evidence_renewed',
            result: 'success',
            targetType: 'source',
            targetId: sourceId,
            metadata: {
              evidenceId: evidence.id,
              basis: input.basis,
              verifiedAt: verifiedAt.toISOString(),
              from: source.status,
              to: 'ACTIVE',
            },
          },
        });
      });
    });
    return this.detail(sourceId);
  }

  // ---- URL list of a public source (HU-033) --------------------------

  /** The URLs the staff registered for a public source, in their order. */
  async getUrlList(sourceId: string): Promise<{ urls: string[] }> {
    const source = await this.requirePublic(sourceId);
    const rows = await this.prisma.sourcePublicUrl.findMany({
      where: { sourceId: source.id },
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
      select: { url: true },
    });
    return { urls: rows.map((r) => r.url) };
  }

  /**
   * Replaces the URL list of a public source (HU-033). Every URL must be
   * https and on the exact host of the source, otherwise the whole list is
   * rejected and nothing changes. Duplicates collapse; an empty list removes
   * it (the indexer then reads the sitemap). Audited with who, how many and a
   * fingerprint of the list.
   */
  async setUrlList(
    actorUserId: string,
    sourceId: string,
    input: unknown,
  ): Promise<{ urls: string[] }> {
    const source = await this.requirePublic(sourceId);
    if (!Array.isArray(input)) throw new SourceRegistryError('INVALID_INPUT');
    if (input.length > MAX_PUBLIC_URL_LIST) {
      throw new SourceRegistryError('TOO_MANY_URLS');
    }
    const urls: string[] = [];
    const seen = new Set<string>();
    for (const [index, entry] of input.entries()) {
      const normalized =
        typeof entry === 'string' && source.domain
          ? normalizeSiteUrl(entry, source.domain)
          : null;
      if (normalized === null) {
        throw new SourceRegistryError('INVALID_URL', `entry ${index + 1}`);
      }
      if (!seen.has(normalized)) {
        seen.add(normalized);
        urls.push(normalized);
      }
    }
    await this.store.withLock(`source.registry:${sourceId}`, async () => {
      await this.prisma.$transaction(async (tx) => {
        const previous = await tx.sourcePublicUrl.count({
          where: { sourceId },
        });
        await tx.sourcePublicUrl.deleteMany({ where: { sourceId } });
        if (urls.length > 0) {
          await tx.sourcePublicUrl.createMany({
            data: urls.map((url, position) => ({ sourceId, url, position })),
          });
        }
        await tx.auditEvent.create({
          data: {
            actorUserId,
            action: 'source.url_list_replaced',
            result: 'success',
            targetType: 'source',
            targetId: sourceId,
            metadata: {
              count: urls.length,
              previousCount: previous,
              fingerprint: createHash('sha256')
                .update(urls.join('\n'))
                .digest('hex'),
            },
          },
        });
      });
    });
    return { urls };
  }

  private async requirePublic(
    sourceId: string,
  ): Promise<{ id: string; domain: string | null }> {
    const source = await this.prisma.source.findUnique({
      where: { id: sourceId },
      select: { id: true, kind: true, domain: true },
    });
    if (!source) throw new SourceRegistryError('SOURCE_NOT_FOUND');
    if (source.kind !== 'PUBLIC') {
      throw new SourceRegistryError('NOT_PUBLIC_SOURCE');
    }
    return source;
  }

  // ---- pause and resume (HU-030) -------------------------------------

  async pause(
    actorUserId: string,
    sourceId: string,
    reason: unknown,
  ): Promise<SourceDetailView> {
    const text = reasonOf(reason);
    await this.changeStatus({
      sourceId,
      from: ['ACTIVE'],
      to: 'PAUSED',
      reason: text,
      action: 'source.paused',
      actorUserId,
    });
    return this.detail(sourceId);
  }

  async resume(
    actorUserId: string,
    sourceId: string,
    reason: unknown,
  ): Promise<SourceDetailView> {
    const text = reasonOf(reason);
    const source = await this.prisma.source.findUnique({
      where: { id: sourceId },
      include: {
        supplier: { select: { status: true } },
        permissionEvidence: {
          orderBy: [{ verifiedAt: 'desc' }, { createdAt: 'desc' }],
          take: 1,
        },
      },
    });
    if (!source) throw new SourceRegistryError('SOURCE_NOT_FOUND');
    if (source.status !== 'PAUSED')
      throw new SourceRegistryError('INVALID_STATE');
    // A private integration of a suspended supplier resumes as SUSPENDED, as
    // the subscription sweep would leave it. A public source resumes only with
    // permission evidence of less than 90 days; otherwise it waits for a new
    // verification (HU-058).
    let to: SourceStatus = 'ACTIVE';
    if (source.kind === 'PUBLIC') {
      const evidence = source.permissionEvidence[0];
      if (!evidence || isEvidenceExpired(evidence, this.clock.now())) {
        to = 'PENDING_VERIFICATION';
      }
    } else if (
      source.isPrivateIntegration &&
      source.supplier.status === 'SUSPENDED'
    ) {
      to = 'SUSPENDED';
    }
    await this.changeStatus({
      sourceId,
      from: ['PAUSED'],
      to,
      reason: text,
      action: 'source.resumed',
      actorUserId,
    });
    // The publications of a private integration come back only when a full
    // reconciliation sees them again (never immediately).
    if (to === 'ACTIVE' && source.isPrivateIntegration) {
      await this.reconciliation?.requestFullSync(sourceId, 'SOURCE_RESUMED');
    }
    return this.detail(sourceId);
  }

  /**
   * A PLATFORM_ADMIN revokes a source whose permission was withdrawn
   * (HU-058): REVOKED, its publications NOT_CURRENT at once and, for a private
   * integration, its credentials deleted. A public source is enabled again
   * only by a new verification.
   */
  async revoke(
    actorUserId: string,
    sourceId: string,
    reason: unknown,
  ): Promise<SourceDetailView> {
    const text = reasonOf(reason);
    await this.store.withLock(`source.registry:${sourceId}`, async () => {
      const from = await this.prisma.source.findUnique({
        where: { id: sourceId },
        select: { status: true, supplierId: true, isPrivateIntegration: true },
      });
      if (!from) throw new SourceRegistryError('SOURCE_NOT_FOUND');
      if (from.status === 'REVOKED') {
        throw new SourceRegistryError('INVALID_STATE');
      }
      await this.store.transaction((repo) => repo.revokeSource(sourceId));
      await this.prisma.$transaction([
        this.prisma.source.update({
          where: { id: sourceId },
          data: { statusReason: text, statusChangedAt: this.clock.now() },
        }),
        this.prisma.auditEvent.create({
          data: {
            actorUserId,
            action: 'source.revoked',
            result: 'success',
            targetType: 'source',
            targetId: sourceId,
            metadata: {
              supplierId: from.supplierId,
              from: from.status,
              to: 'REVOKED',
              reason: text,
              via: 'platform',
              storedAccessRemoved: from.isPrivateIntegration,
            } as Prisma.InputJsonObject,
          },
        }),
      ]);
    });
    return this.detail(sourceId);
  }

  // ---- changes made by the system ------------------------------------

  /**
   * A change of state decided by the system (robots.txt, permanent failure,
   * expired evidence). It never needs a person, it is audited with its reason,
   * and a REVOKED source also loses its credentials (HU-041).
   */
  async systemTransition(
    sourceId: string,
    transition: SystemTransition,
  ): Promise<{ changed: boolean }> {
    if (transition.to === 'REVOKED') {
      const from = await this.prisma.source.findUnique({
        where: { id: sourceId },
        select: { status: true, supplierId: true },
      });
      if (!from) return { changed: false };
      if (from.status === 'REVOKED') return { changed: false };
      await this.store.revokeSource(sourceId);
      await this.prisma.source.update({
        where: { id: sourceId },
        data: {
          statusReason: transition.reason,
          statusChangedAt: this.clock.now(),
        },
      });
      await this.prisma.auditEvent.create({
        data: {
          action: transition.action,
          result: 'success',
          targetType: 'source',
          targetId: sourceId,
          metadata: {
            supplierId: from.supplierId,
            from: from.status,
            to: 'REVOKED',
            reason: transition.reason,
            ...transition.metadata,
          } as Prisma.InputJsonObject,
        },
      });
      return { changed: true };
    }
    return {
      changed: await this.changeStatus({
        sourceId,
        from:
          transition.to === 'PENDING_VERIFICATION'
            ? ['ACTIVE']
            : ['ACTIVE', 'PENDING_VERIFICATION'],
        to: transition.to,
        reason: transition.reason,
        action: transition.action,
        ...(transition.metadata ? { metadata: transition.metadata } : {}),
      }),
    };
  }

  /** Conditional update + audit event in one transaction. */
  private async changeStatus(input: {
    sourceId: string;
    from: SourceStatus[];
    to: SourceStatus;
    reason: string;
    action: string;
    actorUserId?: string;
    metadata?: Record<string, unknown>;
  }): Promise<boolean> {
    const now = this.clock.now();
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.source.findUnique({
        where: { id: input.sourceId },
        select: { status: true, supplierId: true },
      });
      if (!current) throw new SourceRegistryError('SOURCE_NOT_FOUND');
      // The state may have moved while the caller decided: only a source
      // that is still in an allowed state changes.
      const updated = await tx.source.updateMany({
        where: { id: input.sourceId, status: { in: input.from } },
        data: {
          status: input.to,
          statusReason: input.to === 'ACTIVE' ? null : input.reason,
          statusChangedAt: now,
        },
      });
      if (updated.count === 0) {
        if (input.actorUserId) throw new SourceRegistryError('INVALID_STATE');
        return false;
      }
      await tx.auditEvent.create({
        data: {
          ...(input.actorUserId ? { actorUserId: input.actorUserId } : {}),
          action: input.action,
          result: 'success',
          targetType: 'source',
          targetId: input.sourceId,
          metadata: {
            supplierId: current.supplierId,
            from: current.status,
            to: input.to,
            reason: input.reason,
            ...input.metadata,
          } as Prisma.InputJsonObject,
        },
      });
      return true;
    });
  }

  private toView(row: {
    id: string;
    name: string;
    kind: SourceKind;
    isPrivateIntegration: boolean;
    status: SourceStatus;
    statusReason: string | null;
    statusChangedAt: Date | null;
    domain: string | null;
    syncPolicy: unknown;
    createdAt: Date;
    supplier: { id: string; name: string };
  }): SourceView {
    return {
      id: row.id,
      supplier: row.supplier,
      name: row.name,
      kind: row.kind,
      isPrivateIntegration: row.isPrivateIntegration,
      status: row.status,
      statusReason: row.statusReason,
      statusChangedAt: row.statusChangedAt?.toISOString() ?? null,
      domain: row.domain,
      syncPolicy: readSyncPolicy(row.syncPolicy),
      createdAt: row.createdAt.toISOString(),
    };
  }
}

export { DAY_MS as SOURCE_DAY_MS };
