import { BrandDictionary } from '../domain/brand-dictionary.js';
import { contentHash } from '../domain/canonical-json.js';
import {
  NORMALIZER_VERSION,
  normalizePublication,
  withPriceReview,
} from '../domain/normalizer.js';
import {
  offerFromItem,
  offerValuesChanged,
  priceFormatOfKind,
} from '../domain/offer.js';
import {
  classifyError,
  type ClassifiedFailure,
} from '../domain/sync-errors.js';
import type {
  FeedItem,
  PublicationStatus,
  SourceInfo,
  SourceStatus,
  SupplierStatus,
  SyncRunScope,
  SyncRunStatus,
} from '../domain/types.js';
import { validateItem } from '../domain/validation.js';
import {
  noopLogger,
  systemClock,
  type AuditLog,
  type CatalogRepository,
  type CatalogStore,
  type Clock,
  type LoggerPort,
  type FeedReport,
  type FeedStop,
  type FeedStream,
  type PublicationFeed,
  type RunCounts,
  type StoredOffer,
} from './ports.js';

export class SourceNotFoundError extends Error {
  constructor(sourceId: string) {
    super(`Source ${sourceId} does not exist`);
    this.name = 'SourceNotFoundError';
  }
}

export interface SyncRunSummary {
  runId: string;
  sourceId: string;
  status: Exclude<SyncRunStatus, 'RUNNING'>;
  complete: boolean;
  counts: RunCounts;
  errorCode: string | null;
  /** 1-based attempt of its job (HU-036). */
  attempt: number;
  durationMs: number;
  /** Items that could not be processed, with their codes (HU-036). */
  errors: number;
  errorCodes: Record<string, number>;
  /** How a FAILED run is classified; null when the run did not fail. */
  failure: ClassifiedFailure | null;
  /** The access control that stopped a public run on purpose (HU-033). */
  stop?: FeedStop | null;
}

/** A sync that did not run (the source may not sync now). */
export interface SyncSkipped {
  status: 'SKIPPED';
  sourceId: string;
  reason: string;
}

/** What the caller decides, inside the per-source lock, before a run starts. */
export type SyncResolution =
  { run: true; feed: PublicationFeed } | { run: false; reason: string };

export interface ExecuteOptions {
  /** 1-based attempt of the job that asked for the run. */
  attempt?: number;
  /**
   * FULL (default) reads the whole source. PRODUCT refreshes some items after
   * a webhook: it never declares anything missing, and it ends COMPLETED
   * (not PARTIAL) so it does not weigh on the freshness of the source.
   */
  scope?: SyncRunScope;
}

/** Code of an item that could not be stored; the run continues. */
export const ITEM_PROCESSING_FAILED = 'ITEM_PROCESSING_FAILED';
/** Failed items kept per run for the supplier's error list (HU-053). */
export const MAX_ITEM_ERROR_SAMPLE = 100;

export interface IngestionDeps {
  store: CatalogStore;
  audit: AuditLog;
  clock?: Clock;
  logger?: LoggerPort;
  /** Items per transaction. */
  batchSize?: number;
}

interface PreparedItem {
  item: FeedItem;
  externalId: string;
  hash: string;
  invalidReasons: string[];
}

const DEFAULT_BATCH_SIZE = 100;

/**
 * Whether what a source delivers is historical instead of current: only the
 * private integrations of a suspended supplier, or a suspended/revoked private
 * integration (HU-040, HU-041). Public sources are never affected. A
 * reconciliation after a reactivation therefore brings the publications back
 * to ACTIVE only for a supplier that is currently subscribed.
 */
export function isNotCurrent(
  isPrivateIntegration: boolean,
  supplierStatus: SupplierStatus | null,
  sourceStatus: SourceStatus | null,
): boolean {
  return (
    isPrivateIntegration &&
    (supplierStatus === 'SUSPENDED' ||
      sourceStatus === 'SUSPENDED' ||
      sourceStatus === 'REVOKED')
  );
}

const clean = (value: string | null): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

/**
 * Runs one sync of a source (HU-024, HU-025, HU-028). Idempotent: running the
 * same feed twice changes nothing the second time. Runs of the same source
 * are serialized; each batch of items is processed in its own transaction.
 */
export class IngestionService {
  private readonly store: CatalogStore;
  private readonly audit: AuditLog;
  private readonly clock: Clock;
  private readonly logger: LoggerPort;
  private readonly batchSize: number;

  constructor(deps: IngestionDeps) {
    this.store = deps.store;
    this.audit = deps.audit;
    this.clock = deps.clock ?? systemClock;
    this.logger = deps.logger ?? noopLogger;
    this.batchSize = deps.batchSize ?? DEFAULT_BATCH_SIZE;
  }

  /** Runs one sync with a feed that is already decided (no gate). */
  async runSync(
    sourceId: string,
    feed: PublicationFeed,
  ): Promise<SyncRunSummary> {
    const outcome = await this.execute(sourceId, async () => ({
      run: true,
      feed,
    }));
    // A resolution that always runs can never be skipped.
    return outcome as SyncRunSummary;
  }

  /**
   * Runs one sync under the per-source lock (HU-036: never two at once; the
   * second caller waits and then sees what the first one did). `resolve`
   * runs INSIDE the lock, so a gate that depends on the previous run (public
   * sources: one per 24 hours) is race-free.
   */
  async execute(
    sourceId: string,
    resolve: (source: SourceInfo) => Promise<SyncResolution>,
    options: ExecuteOptions = {},
  ): Promise<SyncRunSummary | SyncSkipped> {
    const attempt = options.attempt ?? 1;
    const scope = options.scope ?? 'FULL';
    const known = await this.store.getSource(sourceId);
    if (!known) throw new SourceNotFoundError(sourceId);

    return this.store.withSourceLock(sourceId, async () => {
      // Re-read inside the lock: the supplier may have changed while waiting.
      const source = (await this.store.getSource(sourceId)) ?? known;
      let resolution: SyncResolution;
      try {
        resolution = await resolve(source);
      } catch (error) {
        // Deciding failed (for example robots.txt unreachable): record it as a
        // failed run so the freshness and retry rules see it.
        resolution = { run: true, feed: failingFeed(error) };
      }
      if (!resolution.run) {
        await this.safeAudit({
          action: 'catalog.sync_run.skipped',
          result: 'skipped',
          targetType: 'source',
          targetId: sourceId,
          metadata: { reason: resolution.reason, attempt },
        });
        this.logger.info(
          { sourceId, reason: resolution.reason },
          'sync skipped',
        );
        return { status: 'SKIPPED', sourceId, reason: resolution.reason };
      }
      const startedAt = this.clock.now();
      const run = await this.store.startRun(
        sourceId,
        startedAt,
        attempt,
        scope,
      );
      await this.safeAudit({
        action: 'catalog.sync_run.started',
        result: 'success',
        targetType: 'sync_run',
        targetId: run.id,
        metadata: {
          sourceId,
          supplierId: source.supplierId,
          kind: source.kind,
          attempt,
        },
      });

      const counts: RunCounts = {
        itemsSeen: 0,
        created: 0,
        updated: 0,
        unchanged: 0,
        invalid: 0,
        versions: 0,
        missing: 0,
      };
      const errorCodes: Record<string, number> = {};
      const itemErrorSample: { ref: string; code: string }[] = [];
      const addError = (code: string, n = 1, ref?: string) => {
        errorCodes[code] = (errorCodes[code] ?? 0) + n;
        if (ref && itemErrorSample.length < MAX_ITEM_ERROR_SAMPLE) {
          itemErrorSample.push({ ref, code });
        }
      };
      let status: SyncRunSummary['status'] = 'FAILED';
      let complete = false;
      let errorCode: string | null = null;
      let failure: ClassifiedFailure | null = null;
      let stop: FeedStop | null = null;
      let details: Record<string, number | boolean> | null = null;

      try {
        const dictionary = new BrandDictionary(await this.store.listBrands());
        const stream = await resolution.feed.open(source);
        for await (const delivered of stream.batches()) {
          for (let i = 0; i < delivered.length; i += this.batchSize) {
            const chunk = delivered.slice(i, i + this.batchSize);
            const delta = await this.processChunk(
              source,
              run.id,
              chunk,
              dictionary,
              addError,
            );
            for (const key of Object.keys(delta) as (keyof RunCounts)[]) {
              counts[key] += delta[key];
            }
          }
        }
        const report = readReport(stream);
        for (const item of report.itemErrors) addError(item.code, 1, item.ref);
        stop = report.stop ?? null;
        details = report.details ?? null;
        // A page that could not be read completely: what was seen is saved but
        // nothing may be declared missing (PARTIAL).
        complete = stream.complete && report.unreadablePages === 0;
        if (scope === 'PRODUCT' || scope === 'INCREMENTAL') {
          // A partial read by design: what was seen is saved, nothing is
          // declared missing here (a PRODUCT caller handles the removed
          // variants; the daily FULL reconciliation detects deletions).
          complete = false;
          status = report.unreadablePages === 0 ? 'COMPLETED' : 'PARTIAL';
        } else if (complete) {
          // An item that could not be processed may still exist at the source:
          // while any item failed, nothing is declared missing (the next clean
          // run does it).
          const itemErrors = Object.keys(errorCodes).length > 0;
          counts.missing = await this.store.transaction(async (repo) => {
            if (itemErrors) return 0;
            const supplierStatus = await repo.lockSupplierStatus(
              source.supplierId,
            );
            const sourceStatus = await repo.getSourceStatus(sourceId);
            if (
              isNotCurrent(
                source.isPrivateIntegration,
                supplierStatus,
                sourceStatus,
              )
            )
              return 0;
            return repo.markMissingAtSource(sourceId, run.id);
          });
          status = 'COMPLETED';
        } else {
          // The feed ended early: seen items were saved, nothing is declared missing.
          status = 'PARTIAL';
        }
      } catch (error) {
        status = 'FAILED';
        complete = false;
        failure = classifyError(error);
        errorCode = failure.code;
        // Operator log: error class only, never message or content.
        this.logger.error(
          { runId: run.id, sourceId, errorCode, kind: failure.kind },
          'sync run failed',
        );
      }

      const finishedAt = this.clock.now();
      const errors = Object.values(errorCodes).reduce((a, b) => a + b, 0);
      const durationMs = Math.max(
        0,
        finishedAt.getTime() - startedAt.getTime(),
      );
      await this.store.finishRun(run.id, {
        status,
        complete,
        finishedAt,
        counts,
        errorCode,
        durationMs,
        errors,
        errorCodes,
        itemErrors: itemErrorSample,
        failureKind: failure?.kind ?? null,
        stopReason: stop?.code ?? null,
        details,
      });
      await this.safeAudit({
        action: 'catalog.sync_run.finished',
        result:
          status === 'COMPLETED'
            ? 'success'
            : status === 'PARTIAL'
              ? 'partial'
              : 'failure',
        targetType: 'sync_run',
        targetId: run.id,
        metadata: {
          sourceId,
          status,
          scope,
          complete,
          errorCode,
          attempt,
          durationMs,
          errors,
          errorCodes,
          ...(stop ? { stopReason: stop.code } : {}),
          ...counts,
        },
      });
      this.logger.info(
        { runId: run.id, sourceId, status, attempt, ...counts },
        'sync run finished',
      );
      return {
        runId: run.id,
        sourceId,
        status,
        complete,
        counts,
        errorCode,
        attempt,
        durationMs,
        errors,
        errorCodes,
        failure,
        stop,
      };
    });
  }

  /**
   * One transaction per chunk. When it fails for a reason that belongs to the
   * data (not to the infrastructure), the items are stored one by one so that
   * the single item that cannot be stored is recorded with its code and the
   * rest of the run goes on (HU-036).
   */
  private async processChunk(
    source: SourceInfo,
    runId: string,
    chunk: FeedItem[],
    dictionary: BrandDictionary,
    addError: (code: string, n?: number, ref?: string) => void,
  ): Promise<RunCounts> {
    try {
      return await this.store.transaction((repo) =>
        this.processBatch(repo, source, runId, chunk, dictionary),
      );
    } catch (error) {
      // An unreachable database fails the run (and is retried); only
      // data-caused errors are isolated to the item that causes them.
      if (classifyError(error).kind === 'TRANSIENT') throw error;
      if (chunk.length === 1) {
        addError(ITEM_PROCESSING_FAILED, 1, chunk[0]?.externalId ?? undefined);
        return { ...emptyCounts(), itemsSeen: 1 };
      }
    }
    const total = emptyCounts();
    for (const item of chunk) {
      const delta = await this.processChunk(
        source,
        runId,
        [item],
        dictionary,
        addError,
      );
      for (const key of Object.keys(delta) as (keyof RunCounts)[]) {
        total[key] += delta[key];
      }
    }
    return total;
  }

  private async processBatch(
    repo: CatalogRepository,
    source: SourceInfo,
    runId: string,
    items: FeedItem[],
    dictionary: BrandDictionary,
  ): Promise<RunCounts> {
    const delta: RunCounts = {
      itemsSeen: items.length,
      created: 0,
      updated: 0,
      unchanged: 0,
      invalid: 0,
      versions: 0,
      missing: 0,
    };
    const now = this.clock.now();
    // Locks the supplier row so a concurrent suspension cannot be overwritten.
    const supplierStatus = await repo.lockSupplierStatus(source.supplierId);
    const sourceStatus = await repo.getSourceStatus(source.id);
    const notCurrent = isNotCurrent(
      source.isPrivateIntegration,
      supplierStatus,
      sourceStatus,
    );

    const prepared: PreparedItem[] = items.map((item) => {
      const hash = contentHash(item.raw);
      const declaredId = clean(item.externalId);
      return {
        item,
        hash,
        // A publication without an external id is stored under a deterministic
        // synthetic id, so re-importing the same content stays idempotent.
        externalId: declaredId ?? `invalid-missing-id:${hash.slice(0, 32)}`,
        invalidReasons: validateItem(item, source.kind),
      };
    });
    const existing = await repo.findPublications(
      source.id,
      prepared.map((p) => p.externalId),
    );

    for (const { item, externalId, hash, invalidReasons } of prepared) {
      const status: PublicationStatus =
        invalidReasons.length > 0
          ? 'INVALID'
          : notCurrent
            ? 'NOT_CURRENT'
            : 'ACTIVE';
      const invalidReason =
        invalidReasons.length > 0 ? invalidReasons.join(',') : null;
      const fields = {
        status,
        invalidReason,
        sku: clean(item.sku),
        url: clean(item.url),
        title: clean(item.title),
        brandRaw: clean(item.brand),
        gtin: clean(item.gtin ?? null),
        manufacturerCode: clean(item.manufacturerCode ?? null),
        contentHash: hash,
        lastSeenAt: now,
        lastSeenRunId: runId,
        mapperVersion: item.provenance?.mapperVersion ?? null,
      };
      if (status === 'INVALID') delta.invalid += 1;
      const { values: offerValues, priceAmbiguous } = offerFromItem(
        item,
        priceFormatOfKind(source.kind),
      );
      const normalize = () =>
        withPriceReview(
          normalizePublication(
            { title: fields.title, brandRaw: fields.brandRaw },
            dictionary,
          ),
          priceAmbiguous,
        );

      const current = existing.get(externalId);
      let publicationId: string;
      let changed: boolean;
      let offer = current?.offer ?? null;

      if (!current) {
        const created = await repo.createPublication({
          ...fields,
          firstImportedAt: now,
          supplierId: source.supplierId,
          sourceId: source.id,
          externalId,
          normalization: normalize(),
        });
        existing.set(externalId, created);
        publicationId = created.id;
        offer = null;
        changed = true;
        await repo.appendVersion({
          publicationId,
          syncRunId: runId,
          contentHash: hash,
          raw: item.raw,
          sourceKind: source.kind,
          provenance: item.provenance ?? null,
        });
        delta.versions += 1;
        delta.created += 1;
      } else {
        publicationId = current.id;
        const contentChanged = current.contentHash !== hash;
        const needsNormalization =
          contentChanged || current.normalizerVersion !== NORMALIZER_VERSION;
        const patch = needsNormalization
          ? { ...fields, normalization: normalize() }
          : fields;
        const updated = await repo.updatePublication(current.id, patch);
        existing.set(externalId, updated);
        if (contentChanged) {
          await repo.appendVersion({
            publicationId,
            syncRunId: runId,
            contentHash: hash,
            raw: item.raw,
            sourceKind: source.kind,
            provenance: item.provenance ?? null,
          });
          delta.versions += 1;
        }
        changed =
          contentChanged ||
          current.status !== status ||
          current.invalidReason !== invalidReason;
      }

      if (status !== 'INVALID') {
        const values = offerValues;
        let nextOffer: StoredOffer;
        if (!offer) {
          nextOffer = await repo.createOffer(publicationId, values, now);
          changed = true;
        } else if (offerValuesChanged(offer.values, values)) {
          await repo.appendOfferHistory({
            offerId: offer.id,
            syncRunId: runId,
            values: offer.values,
            validFrom: offer.validFrom,
            validTo: now,
          });
          nextOffer = await repo.updateOffer(offer.id, values, {
            verifiedAt: now,
            validFrom: now,
          });
          changed = true;
        } else {
          // Same price/stock/tax: only the verification date (and shipping) move.
          nextOffer = await repo.updateOffer(offer.id, values, {
            verifiedAt: now,
          });
        }
        // Keep the in-batch cache consistent for a repeated external id.
        const cached = existing.get(externalId);
        if (cached) existing.set(externalId, { ...cached, offer: nextOffer });
      }

      if (current) {
        if (changed) delta.updated += 1;
        else delta.unchanged += 1;
      }
    }
    return delta;
  }

  private async safeAudit(
    event: Parameters<AuditLog['record']>[0],
  ): Promise<void> {
    try {
      await this.audit.record(event);
    } catch (error) {
      this.logger.error(
        {
          action: event.action,
          errorCode: error instanceof Error ? error.name : 'UnknownError',
        },
        'failed to record audit event',
      );
    }
  }
}

const emptyCounts = (): RunCounts => ({
  itemsSeen: 0,
  created: 0,
  updated: 0,
  unchanged: 0,
  invalid: 0,
  versions: 0,
  missing: 0,
});

const readReport = (stream: FeedStream): FeedReport =>
  stream.report?.() ?? { itemErrors: [], unreadablePages: 0 };

/** A feed whose `open` throws what stopped the run from starting. */
function failingFeed(error: unknown): PublicationFeed {
  return {
    open: () => Promise.reject(error instanceof Error ? error : new Error()),
  };
}
