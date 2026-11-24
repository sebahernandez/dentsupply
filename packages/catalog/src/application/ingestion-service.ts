import { BrandDictionary } from '../domain/brand-dictionary.js';
import { contentHash } from '../domain/canonical-json.js';
import {
  NORMALIZER_VERSION,
  normalizePublication,
  withPriceReview,
} from '../domain/normalizer.js';
import { offerFromItem, offerValuesChanged } from '../domain/offer.js';
import type {
  FeedItem,
  PublicationStatus,
  SourceInfo,
  SourceStatus,
  SupplierStatus,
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
}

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
function isNotCurrent(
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

  async runSync(
    sourceId: string,
    feed: PublicationFeed,
  ): Promise<SyncRunSummary> {
    const known = await this.store.getSource(sourceId);
    if (!known) throw new SourceNotFoundError(sourceId);

    return this.store.withSourceLock(sourceId, async () => {
      // Re-read inside the lock: the supplier may have changed while waiting.
      const source = (await this.store.getSource(sourceId)) ?? known;
      const run = await this.store.startRun(sourceId, this.clock.now());
      await this.safeAudit({
        action: 'catalog.sync_run.started',
        result: 'success',
        targetType: 'sync_run',
        targetId: run.id,
        metadata: {
          sourceId,
          supplierId: source.supplierId,
          kind: source.kind,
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
      let status: SyncRunSummary['status'] = 'FAILED';
      let complete = false;
      let errorCode: string | null = null;

      try {
        const dictionary = new BrandDictionary(await this.store.listBrands());
        const stream = await feed.open(source);
        for await (const delivered of stream.batches()) {
          for (let i = 0; i < delivered.length; i += this.batchSize) {
            const chunk = delivered.slice(i, i + this.batchSize);
            const delta = await this.store.transaction((repo) =>
              this.processBatch(repo, source, run.id, chunk, dictionary),
            );
            for (const key of Object.keys(delta) as (keyof RunCounts)[]) {
              counts[key] += delta[key];
            }
          }
        }
        complete = stream.complete;
        if (complete) {
          counts.missing = await this.store.transaction(async (repo) => {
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
        errorCode = error instanceof Error ? error.name : 'UnknownError';
        // Operator log: error class only, never message or content.
        this.logger.error(
          { runId: run.id, sourceId, errorCode },
          'sync run failed',
        );
      }

      await this.store.finishRun(run.id, {
        status,
        complete,
        finishedAt: this.clock.now(),
        counts,
        errorCode,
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
        metadata: { sourceId, status, complete, errorCode, ...counts },
      });
      this.logger.info(
        { runId: run.id, sourceId, status, ...counts },
        'sync run finished',
      );
      return { runId: run.id, sourceId, status, complete, counts, errorCode };
    });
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
        invalidReasons: validateItem(item),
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
      };
      if (status === 'INVALID') delta.invalid += 1;
      const { values: offerValues, priceAmbiguous } = offerFromItem(item);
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
