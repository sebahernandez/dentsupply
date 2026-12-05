import { Prisma, type PrismaClient } from '@dentsupply/db';
import type { BrandEntry } from '../domain/brand-dictionary.js';
import { D, decimalToString } from '../domain/decimal.js';
import type { Normalization } from '../domain/normalizer.js';
import type { OfferValues } from '../domain/offer.js';
import type {
  ItemProvenance,
  JsonValue,
  SourceInfo,
  SourceKind,
  SourceStatus,
  SyncRunScope,
} from '../domain/types.js';
import type {
  CatalogRepository,
  CatalogStore,
  NewPublication,
  OfferHistoryEntry,
  PublicationPatch,
  RemapPatch,
  RunFinish,
  StoredOffer,
  StoredPublication,
} from '../application/ports.js';

type Db = PrismaClient | Prisma.TransactionClient;

const LOCK_TIMEOUT_MS = 2 * 60 * 60 * 1000;

const decimalOut = (value: Prisma.Decimal | null): string | null =>
  value === null ? null : decimalToString(new D(value.toString()));

type PublicationRow = Prisma.PublicationGetPayload<{
  include: { offer: true };
}>;
type OfferRow = NonNullable<PublicationRow['offer']>;

function toStoredOffer(row: OfferRow): StoredOffer {
  return {
    id: row.id,
    verifiedAt: row.verifiedAt,
    validFrom: row.validFrom,
    values: {
      price: decimalOut(row.price),
      currency: row.currency,
      currencyDeclared: row.currencyDeclared,
      taxStatus: row.taxStatus,
      stockReported: row.stockReported,
      stockState: row.stockState,
      stockQuantity: decimalOut(row.stockQuantity),
      inventoryTracked: row.inventoryTracked,
      shipping: row.shipping,
    },
  };
}

function toStored(row: PublicationRow): StoredPublication {
  return {
    id: row.id,
    sourceId: row.sourceId,
    lastSeenAt: row.lastSeenAt,
    mapperVersion: row.mapperVersion,
    status: row.status,
    invalidReason: row.invalidReason,
    contentHash: row.contentHash,
    normalizerVersion: row.normalizerVersion,
    title: row.title,
    brandRaw: row.brandRaw,
    normalization: {
      normalizerVersion: row.normalizerVersion,
      brandMatch: row.brandMatch,
      brandId: row.brandId,
      packType: row.packType,
      unitsPerPack: row.unitsPerPack,
      unitType: row.unitType,
      contentPerUnit: decimalOut(row.contentPerUnit),
      contentUnit: row.contentUnit,
      needsReview: row.needsReview,
    },
    override: {
      brandId: row.overrideBrandId,
      packType: row.overridePackType,
      unitsPerPack: row.overrideUnitsPerPack,
      unitType: row.overrideUnitType,
      contentPerUnit: decimalOut(row.overrideContentPerUnit),
      contentUnit: row.overrideContentUnit,
    },
    offer: row.offer ? toStoredOffer(row.offer) : null,
  };
}

const normalizationData = (n: Normalization) => ({
  normalizerVersion: n.normalizerVersion,
  brandMatch: n.brandMatch,
  brandId: n.brandId,
  packType: n.packType,
  unitsPerPack: n.unitsPerPack,
  unitType: n.unitType,
  contentPerUnit: n.contentPerUnit,
  contentUnit: n.contentUnit,
  needsReview: { set: n.needsReview },
});

const offerData = (values: OfferValues) => ({
  price: values.price,
  currency: values.currency,
  currencyDeclared: values.currencyDeclared,
  taxStatus: values.taxStatus,
  stockReported: values.stockReported,
  stockState: values.stockState,
  stockQuantity: values.stockQuantity,
  inventoryTracked: values.inventoryTracked,
  shipping: values.shipping,
});

export class PrismaCatalogRepository implements CatalogRepository {
  constructor(protected readonly db: Db) {}

  async getSource(sourceId: string): Promise<SourceInfo | null> {
    const row = await this.db.source.findUnique({
      where: { id: sourceId },
      include: { supplier: true },
    });
    if (!row) return null;
    return {
      id: row.id,
      kind: row.kind,
      name: row.name,
      isPrivateIntegration: row.isPrivateIntegration,
      supplierId: row.supplierId,
      supplierStatus: row.supplier.status,
      status: row.status,
      domain: row.domain,
    };
  }

  async listBrands(): Promise<BrandEntry[]> {
    const rows = await this.db.brand.findMany({ include: { aliases: true } });
    return rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      name: row.name,
      aliases: row.aliases.map((alias) => alias.alias),
    }));
  }

  async startRun(
    sourceId: string,
    startedAt: Date,
    attempt = 1,
    scope: SyncRunScope = 'FULL',
  ): Promise<{ id: string }> {
    // Callers hold the per-source lock, so any RUNNING run is a dead one.
    await this.db.syncRun.updateMany({
      where: { sourceId, status: 'RUNNING' },
      data: { status: 'FAILED', finishedAt: startedAt, errorCode: 'ABANDONED' },
    });
    const run = await this.db.syncRun.create({
      data: { sourceId, startedAt, attempt, scope },
      select: { id: true },
    });
    return run;
  }

  async finishRun(runId: string, finish: RunFinish): Promise<void> {
    await this.db.syncRun.update({
      where: { id: runId },
      data: {
        status: finish.status,
        complete: finish.complete,
        finishedAt: finish.finishedAt,
        errorCode: finish.errorCode,
        durationMs: finish.durationMs,
        errors: finish.errors,
        errorCodes: finish.errorCodes,
        failureKind: finish.failureKind,
        stopReason: finish.stopReason ?? null,
        ...(finish.details ? { details: finish.details } : {}),
        ...finish.counts,
      },
    });
    if (finish.itemErrors && finish.itemErrors.length > 0) {
      await this.db.syncRunItemError.createMany({
        data: finish.itemErrors.map((item) => ({
          syncRunId: runId,
          ref: item.ref.slice(0, 300),
          code: item.code.slice(0, 100),
        })),
      });
    }
  }

  async lockSupplierStatus(
    supplierId: string,
  ): Promise<SourceInfo['supplierStatus'] | null> {
    const rows = await this.db.$queryRaw<
      { status: SourceInfo['supplierStatus'] }[]
    >(
      Prisma.sql`SELECT "status"::text AS "status" FROM "suppliers" WHERE "id" = ${supplierId}::uuid FOR SHARE`,
    );
    return rows[0]?.status ?? null;
  }

  async getSourceStatus(sourceId: string): Promise<SourceStatus | null> {
    const row = await this.db.source.findUnique({
      where: { id: sourceId },
      select: { status: true },
    });
    return row?.status ?? null;
  }

  async findPublications(
    sourceId: string,
    externalIds: string[],
  ): Promise<Map<string, StoredPublication>> {
    const rows = await this.db.publication.findMany({
      where: { sourceId, externalId: { in: externalIds } },
      include: { offer: true },
    });
    return new Map(rows.map((row) => [row.externalId, toStored(row)]));
  }

  async createPublication(data: NewPublication): Promise<StoredPublication> {
    const { normalization, ...fields } = data;
    const row = await this.db.publication.create({
      data: {
        ...fields,
        ...normalizationData(normalization),
        needsReview: normalization.needsReview,
      },
      include: { offer: true },
    });
    return toStored(row);
  }

  async updatePublication(
    id: string,
    patch: PublicationPatch,
  ): Promise<StoredPublication> {
    const { normalization, ...fields } = patch;
    const row = await this.db.publication.update({
      where: { id },
      data: {
        ...fields,
        ...(normalization ? normalizationData(normalization) : {}),
      },
      include: { offer: true },
    });
    return toStored(row);
  }

  async appendVersion(data: {
    publicationId: string;
    syncRunId: string;
    contentHash: string;
    raw: JsonValue;
    sourceKind: SourceKind;
    provenance: ItemProvenance | null;
  }): Promise<void> {
    const { provenance, ...fields } = data;
    await this.db.publicationVersion.create({
      data: {
        ...fields,
        raw: data.raw as Prisma.InputJsonValue,
        endpoint: provenance?.endpoint ?? null,
        apiVersion: provenance?.apiVersion ?? null,
        fetchedAt: provenance?.fetchedAt ?? null,
        mapperVersion: provenance?.mapperVersion ?? null,
      },
    });
  }

  async createOffer(
    publicationId: string,
    values: OfferValues,
    at: Date,
  ): Promise<StoredOffer> {
    const row = await this.db.offer.create({
      data: {
        publicationId,
        ...offerData(values),
        verifiedAt: at,
        validFrom: at,
      },
    });
    return toStoredOffer(row);
  }

  async updateOffer(
    offerId: string,
    values: OfferValues,
    change: { verifiedAt: Date; validFrom?: Date },
  ): Promise<StoredOffer> {
    const row = await this.db.offer.update({
      where: { id: offerId },
      data: {
        ...offerData(values),
        verifiedAt: change.verifiedAt,
        ...(change.validFrom ? { validFrom: change.validFrom } : {}),
      },
    });
    return toStoredOffer(row);
  }

  async appendOfferHistory(entry: OfferHistoryEntry): Promise<void> {
    await this.db.offerHistory.create({
      data: {
        offerId: entry.offerId,
        syncRunId: entry.syncRunId,
        price: entry.values.price,
        currency: entry.values.currency,
        taxStatus: entry.values.taxStatus,
        stockReported: entry.values.stockReported,
        stockState: entry.values.stockState,
        validFrom: entry.validFrom,
        validTo: entry.validTo,
      },
    });
  }

  async markMissingAtSource(sourceId: string, runId: string): Promise<number> {
    const result = await this.db.publication.updateMany({
      where: {
        sourceId,
        status: { in: ['ACTIVE', 'NOT_CURRENT'] },
        OR: [{ lastSeenRunId: null }, { lastSeenRunId: { not: runId } }],
      },
      data: { status: 'MISSING_AT_SOURCE' },
    });
    return result.count;
  }

  async suspendSupplier(supplierId: string): Promise<number | null> {
    // Exclusive lock: waits for in-flight ingestion batches of this supplier
    // (which hold a shared lock) and makes later ones see SUSPENDED.
    const rows = await this.db.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT "id" FROM "suppliers" WHERE "id" = ${supplierId}::uuid FOR UPDATE`,
    );
    if (rows.length === 0) return null;
    await this.db.supplier.update({
      where: { id: supplierId },
      data: { status: 'SUSPENDED' },
    });
    // Only ACTIVE integrations: a PAUSED or REVOKED one keeps its own state.
    await this.db.source.updateMany({
      where: {
        supplierId,
        isPrivateIntegration: true,
        status: 'ACTIVE',
      },
      data: { status: 'SUSPENDED' },
    });
    const result = await this.db.publication.updateMany({
      where: {
        supplierId,
        source: { is: { isPrivateIntegration: true } },
        status: { in: ['ACTIVE', 'MISSING_AT_SOURCE'] },
      },
      data: { status: 'NOT_CURRENT' },
    });
    return result.count;
  }

  async reactivateSupplier(supplierId: string): Promise<string[] | null> {
    const rows = await this.db.$queryRaw<{ id: string }[]>(
      Prisma.sql`SELECT "id" FROM "suppliers" WHERE "id" = ${supplierId}::uuid FOR UPDATE`,
    );
    if (rows.length === 0) return null;
    await this.db.supplier.update({
      where: { id: supplierId },
      data: { status: 'ACTIVE' },
    });
    const suspended = await this.db.source.findMany({
      where: {
        supplierId,
        isPrivateIntegration: true,
        status: 'SUSPENDED',
      },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    await this.db.source.updateMany({
      where: { id: { in: suspended.map((s) => s.id) } },
      data: { status: 'ACTIVE' },
    });
    return suspended.map((s) => s.id);
  }

  async revokeSource(sourceId: string): Promise<boolean> {
    const source = await this.db.source.findUnique({
      where: { id: sourceId },
      select: { supplierId: true },
    });
    if (!source) return false;
    // Same exclusive lock as a suspension: in-flight ingestion batches of this
    // supplier finish first and later ones see the source as REVOKED.
    await this.db.$queryRaw(
      Prisma.sql`SELECT "id" FROM "suppliers" WHERE "id" = ${source.supplierId}::uuid FOR UPDATE`,
    );
    await this.db.sourceCredential.deleteMany({ where: { sourceId } });
    await this.db.source.update({
      where: { id: sourceId },
      data: { status: 'REVOKED' },
    });
    await this.db.publication.updateMany({
      where: {
        sourceId,
        status: { in: ['ACTIVE', 'MISSING_AT_SOURCE'] },
      },
      data: { status: 'NOT_CURRENT' },
    });
    return true;
  }

  async getLatestOriginal(
    publicationId: string,
  ): Promise<JsonValue | undefined> {
    const row = await this.db.publicationVersion.findFirst({
      where: { publicationId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { raw: true },
    });
    return row ? (row.raw as JsonValue) : undefined;
  }

  async remapPublication(id: string, patch: RemapPatch): Promise<void> {
    const { normalization, ...fields } = patch;
    await this.db.publication.update({
      where: { id },
      data: { ...fields, ...normalizationData(normalization) },
    });
  }

  async listPublicationsAfter(
    cursor: string | null,
    limit: number,
    sourceId?: string,
  ): Promise<StoredPublication[]> {
    const rows = await this.db.publication.findMany({
      where: {
        ...(cursor ? { id: { gt: cursor } } : {}),
        ...(sourceId ? { sourceId } : {}),
      },
      orderBy: { id: 'asc' },
      take: limit,
      include: { offer: true },
    });
    return rows.map(toStored);
  }

  async updateNormalization(
    id: string,
    normalization: Normalization,
  ): Promise<void> {
    // Only automatic columns: overrides and versions are never touched here.
    await this.db.publication.update({
      where: { id },
      data: normalizationData(normalization),
    });
  }
}

/** Prisma implementation of the catalog persistence port. */
export class PrismaCatalogStore
  extends PrismaCatalogRepository
  implements CatalogStore
{
  constructor(private readonly client: PrismaClient) {
    super(client);
  }

  transaction<T>(fn: (repo: CatalogRepository) => Promise<T>): Promise<T> {
    return this.client.$transaction(
      (tx) => fn(new PrismaCatalogRepository(tx)),
      {
        timeout: 60_000,
        maxWait: 30_000,
      },
    );
  }

  /**
   * Holds a transaction-scoped PostgreSQL advisory lock keyed by the source
   * for as long as `fn` runs. The lock lives on a dedicated connection; the
   * work itself uses other connections. If the process dies the connection
   * closes and PostgreSQL releases the lock, so there is no stale lock.
   */
  withSourceLock<T>(sourceId: string, fn: () => Promise<T>): Promise<T> {
    return this.withLock(`catalog.source:${sourceId}`, fn);
  }

  /** Same mechanism for any named lock (for example one per supplier). */
  withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    return this.client.$transaction(
      async (tx) => {
        await tx.$executeRaw(
          Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`,
        );
        return fn();
      },
      { timeout: LOCK_TIMEOUT_MS, maxWait: 60_000 },
    );
  }
}
