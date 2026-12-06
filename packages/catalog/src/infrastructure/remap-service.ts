import { BrandDictionary } from '../domain/brand-dictionary.js';
import {
  MapperRegistry,
  mapRecord,
  type ConnectorMapper,
} from '../domain/mapper.js';
import { normalizePublication, withPriceReview } from '../domain/normalizer.js';
import {
  offerFromItem,
  offerValuesChanged,
  priceFormatOfKind,
} from '../domain/offer.js';
import { validateItem } from '../domain/validation.js';
import {
  SourceNotFoundError,
  isNotCurrent,
} from '../application/ingestion-service.js';
import {
  noopLogger,
  systemClock,
  type AuditLog,
  type CatalogRepository,
  type Clock,
  type LoggerPort,
  type StoredPublication,
} from '../application/ports.js';
import type { PrismaCatalogStore } from './prisma-catalog-store.js';

export interface RemapSummary {
  sourceId: string;
  mapperVersion: string;
  examined: number;
  /** Publications whose derived fields were recomputed. */
  remapped: number;
  /** Already derived with the current mapper (skipped unless forced). */
  upToDate: number;
  /** Publications whose original the mapper could not read: left untouched. */
  failed: number;
  /** Publications that had no stored original (nothing to derive from). */
  withoutOriginal: number;
}

export interface RemapDeps {
  store: PrismaCatalogStore;
  mappers: MapperRegistry;
  audit?: AuditLog;
  clock?: Clock;
  logger?: LoggerPort;
}

const PAGE = 200;

/**
 * Remap of a source (HU-037): re-derives the publication fields and the offer
 * from the LATEST stored original with the CURRENT mapper. It never writes a
 * version (the originals are immutable), never touches manual overrides or
 * manual links (HU-029), keeps the verification date, and records a change of
 * price, stock or tax in the offer history like any other change. Runs hold
 * the per-source lock, so a remap never overlaps a sync of the same source.
 * A later matching pass re-evaluates the links (manual ones are preserved).
 */
export class RemapService {
  private readonly clock: Clock;
  private readonly logger: LoggerPort;

  constructor(private readonly deps: RemapDeps) {
    this.clock = deps.clock ?? systemClock;
    this.logger = deps.logger ?? noopLogger;
  }

  async remapSource(
    sourceId: string,
    options: { force?: boolean } = {},
  ): Promise<RemapSummary> {
    const { store } = this.deps;
    const source = await store.getSource(sourceId);
    if (!source) throw new SourceNotFoundError(sourceId);
    const mapper = this.deps.mappers.require(source.kind);
    return store.withSourceLock(sourceId, async () => {
      const dictionary = new BrandDictionary(await store.listBrands());
      const summary: RemapSummary = {
        sourceId,
        mapperVersion: mapper.version,
        examined: 0,
        remapped: 0,
        upToDate: 0,
        failed: 0,
        withoutOriginal: 0,
      };
      let cursor: string | null = null;
      for (;;) {
        const page: StoredPublication[] = await store.listPublicationsAfter(
          cursor,
          PAGE,
          sourceId,
        );
        if (page.length === 0) break;
        for (const publication of page) {
          cursor = publication.id;
          summary.examined += 1;
          if (!options.force && publication.mapperVersion === mapper.version) {
            summary.upToDate += 1;
            continue;
          }
          const outcome = await store.transaction((repo) =>
            this.remapOne(repo, source, mapper, dictionary, publication),
          );
          summary[outcome] += 1;
        }
        if (page.length < PAGE) break;
      }
      await this.deps.audit?.record({
        action: 'catalog.remap.finished',
        result: 'success',
        targetType: 'source',
        targetId: sourceId,
        metadata: { ...summary },
      });
      this.logger.info({ ...summary }, 'remap finished');
      return summary;
    });
  }

  private async remapOne(
    repo: CatalogRepository,
    source: NonNullable<Awaited<ReturnType<CatalogRepository['getSource']>>>,
    mapper: ConnectorMapper,
    dictionary: BrandDictionary,
    publication: StoredPublication,
  ): Promise<'remapped' | 'failed' | 'withoutOriginal'> {
    const raw = await repo.getLatestOriginal(publication.id);
    if (raw === undefined) return 'withoutOriginal';
    const mapped = mapRecord(mapper, {
      payload: raw,
      endpoint: null,
      apiVersion: null,
      fetchedAt: publication.lastSeenAt,
    });
    // The mapper still cannot read it: keep what is there.
    if (mapped.errorCode) return 'failed';
    const item = mapped.item;
    const clean = (value: string | null | undefined): string | null => {
      if (typeof value !== 'string') return null;
      const trimmed = value.trim();
      return trimmed === '' ? null : trimmed;
    };
    const invalidReasons = validateItem(item, source.kind);
    const supplierStatus = await repo.lockSupplierStatus(source.supplierId);
    const sourceStatus = await repo.getSourceStatus(source.id);
    // Only INVALID <-> valid moves here: a publication that is MISSING or
    // NOT_CURRENT keeps that state (the sync owns it).
    const status =
      invalidReasons.length > 0
        ? 'INVALID'
        : publication.status === 'INVALID'
          ? isNotCurrent(
              source.isPrivateIntegration,
              supplierStatus,
              sourceStatus,
            )
            ? 'NOT_CURRENT'
            : 'ACTIVE'
          : publication.status;
    const { values, priceAmbiguous } = offerFromItem(
      item,
      priceFormatOfKind(source.kind),
    );
    const title = clean(item.title);
    const brandRaw = clean(item.brand);
    await repo.remapPublication(publication.id, {
      status,
      invalidReason:
        invalidReasons.length > 0 ? invalidReasons.join(',') : null,
      sku: clean(item.sku),
      url: clean(item.url),
      title,
      brandRaw,
      gtin: clean(item.gtin ?? null),
      manufacturerCode: clean(item.manufacturerCode ?? null),
      mapperVersion: mapper.version,
      normalization: withPriceReview(
        normalizePublication({ title, brandRaw }, dictionary),
        priceAmbiguous,
      ),
    });
    if (status !== 'INVALID') {
      const now = this.clock.now();
      if (!publication.offer) {
        // Newly readable: its verification is when the source last had it.
        await repo.createOffer(publication.id, values, publication.lastSeenAt);
      } else if (offerValuesChanged(publication.offer.values, values)) {
        await repo.appendOfferHistory({
          offerId: publication.offer.id,
          syncRunId: null,
          values: publication.offer.values,
          validFrom: publication.offer.validFrom,
          validTo: now,
        });
        // The verification date stays: a remap verifies nothing.
        await repo.updateOffer(publication.offer.id, values, {
          verifiedAt: publication.offer.verifiedAt,
          validFrom: now,
        });
      } else {
        await repo.updateOffer(publication.offer.id, values, {
          verifiedAt: publication.offer.verifiedAt,
        });
      }
    }
    return 'remapped';
  }
}
