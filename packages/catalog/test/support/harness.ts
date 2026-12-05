import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createPrismaClient, type PrismaClient } from '@dentsupply/db';
import {
  AlternativesService,
  CanonicalLoader,
  IngestionService,
  MatchingService,
  PlatformRoles,
  PrismaAuditLog,
  PrismaCatalogStore,
  RenormalizationService,
  ReviewService,
  SupplierSuspensionService,
  loadBrandDictionaryFromPath,
  parseCanonicalFile,
  type CanonicalFile,
  type Clock,
  type FeedItem,
  type FeedStream,
  type JsonValue,
  type PublicationFeed,
  type SourceInfo,
} from '../../src/index.js';
import { CATALOG_E2E_DATABASE_URL } from './database-url.js';

export class FakeClock implements Clock {
  constructor(private current = new Date('2026-11-23T12:00:00.000Z')) {}
  now(): Date {
    return new Date(this.current);
  }
  set(value: string): void {
    this.current = new Date(value);
  }
  advanceMinutes(minutes: number): void {
    this.current = new Date(this.current.getTime() + minutes * 60_000);
  }
}

/** Raw item as an import file would carry it. */
export interface RawFileItem {
  [key: string]: JsonValue | undefined;
}

export function fileItem(overrides: RawFileItem = {}): FeedItem {
  const raw = {
    id: 'p-1',
    sku: 'SKU-1',
    url: 'https://tienda.example.test/p/1',
    title: 'Anestesia caja 50 carpules 1,8 ml',
    brand: 'Marca Ejemplo A',
    description: '<p>Descripción</p>',
    price: '12990',
    currency: 'CLP',
    priceIncludesTax: true,
    stock: 10,
    ...overrides,
  };
  // Mirrors the FILE_IMPORT mapping, so tests exercise the same item shape.
  const record = Object.fromEntries(
    Object.entries(raw).filter(([, value]) => value !== undefined),
  ) as Record<string, JsonValue>;
  return mapRecord(record);
}

function mapRecord(record: Record<string, JsonValue>): FeedItem {
  const tax = record.priceIncludesTax;
  const asText = (v: JsonValue | undefined) =>
    typeof v === 'string' ? v : typeof v === 'number' ? String(v) : null;
  const price = record.price;
  const stock = record.stock;
  return {
    externalId: asText(record.id),
    sku: asText(record.sku),
    url: asText(record.url),
    title: asText(record.title),
    brand: asText(record.brand),
    price:
      typeof price === 'string' || typeof price === 'number' ? price : null,
    currency: asText(record.currency),
    taxStatus:
      tax === true ? 'INCLUDED' : tax === false ? 'EXCLUDED' : 'UNKNOWN',
    stock:
      typeof stock === 'string' ||
      typeof stock === 'number' ||
      typeof stock === 'boolean'
        ? stock
        : null,
    shipping: asText(record.shipping),
    gtin: asText(record.gtin),
    manufacturerCode: asText(record.manufacturerCode),
    raw: record,
  };
}

export interface FeedOptions {
  complete?: boolean;
  /** Items per batch delivered by the feed. */
  batchSize?: number;
  /** Throw after this many batches have been delivered. */
  failAfterBatches?: number;
  /** Wait before yielding each batch. */
  delayMs?: number;
  /** The feed does not deliver its first batch until this promise settles. */
  gate?: Promise<void>;
}

/** In-memory PublicationFeed used to drive runs deterministically. */
export class InMemoryFeed implements PublicationFeed {
  constructor(
    private readonly items: FeedItem[],
    private readonly options: FeedOptions = {},
  ) {}

  async open(_source: SourceInfo): Promise<FeedStream> {
    const { items, options } = this;
    const size = options.batchSize ?? 100;
    return {
      complete: options.complete ?? true,
      async *batches() {
        let delivered = 0;
        if (options.gate) await options.gate;
        for (let i = 0; i < items.length; i += size) {
          if (options.delayMs)
            await new Promise((r) => setTimeout(r, options.delayMs));
          if (
            options.failAfterBatches !== undefined &&
            delivered >= options.failAfterBatches
          ) {
            throw new Error('feed went away');
          }
          delivered += 1;
          yield items.slice(i, i + size);
        }
        if (
          options.failAfterBatches !== undefined &&
          delivered >= options.failAfterBatches
        ) {
          throw new Error('feed went away');
        }
      },
    };
  }
}

export interface Harness {
  prisma: PrismaClient;
  clock: FakeClock;
  ingestion: IngestionService;
  suspension: SupplierSuspensionService;
  renormalization: RenormalizationService;
  store: PrismaCatalogStore;
  matching: MatchingService;
  loader: CanonicalLoader;
  review: ReviewService;
  alternatives: AlternativesService;
  roles: PlatformRoles;
  /** Runs one sync of the source with the given items. */
  sync(
    sourceId: string,
    items: FeedItem[],
    options?: FeedOptions,
  ): ReturnType<IngestionService['runSync']>;
  close(): Promise<void>;
}

export function createHarness(batchSize?: number): Harness {
  const prisma = createPrismaClient(CATALOG_E2E_DATABASE_URL);
  const clock = new FakeClock();
  const store = new PrismaCatalogStore(prisma);
  const audit = new PrismaAuditLog(prisma);
  const ingestion = new IngestionService({
    store,
    audit,
    clock,
    ...(batchSize ? { batchSize } : {}),
  });
  const matching = new MatchingService({ prisma, clock });
  return {
    prisma,
    clock,
    store,
    matching,
    loader: new CanonicalLoader(prisma),
    review: new ReviewService({ prisma, matching, clock }),
    alternatives: new AlternativesService(prisma),
    roles: new PlatformRoles(prisma),
    ingestion,
    suspension: new SupplierSuspensionService({ store, audit }),
    renormalization: new RenormalizationService({ store }),
    sync: (sourceId, items, options) =>
      ingestion.runSync(sourceId, new InMemoryFeed(items, options)),
    close: () => prisma.$disconnect(),
  };
}

export async function resetDatabase(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE suppliers, brands, brand_aliases, audit_events, users, canonical_categories CASCADE',
  );
}

export async function createSource(
  prisma: PrismaClient,
  options: {
    supplierId?: string;
    supplierKind?: 'ASSOCIATE' | 'EXTERNAL';
    kind?: 'FILE_IMPORT' | 'SHOPIFY' | 'PUBLIC';
    isPrivateIntegration?: boolean;
    name?: string;
  } = {},
): Promise<{ supplierId: string; sourceId: string }> {
  const supplierId =
    options.supplierId ??
    (
      await prisma.supplier.create({
        data: {
          name: 'Proveedor Ejemplo',
          kind: options.supplierKind ?? 'ASSOCIATE',
        },
      })
    ).id;
  const source = await prisma.source.create({
    data: {
      supplierId,
      name: options.name ?? 'Fuente de ejemplo',
      kind: options.kind ?? 'FILE_IMPORT',
      isPrivateIntegration: options.isPrivateIntegration ?? false,
    },
  });
  return { supplierId, sourceId: source.id };
}

const repoFile = (name: string) =>
  fileURLToPath(new URL(`../../../../data/catalog/${name}`, import.meta.url));

/** The repository's fictitious canonical catalog, parsed. */
export function repoCanonicalFile(): CanonicalFile {
  return parseCanonicalFile(readFileSync(repoFile('canonical.json'), 'utf8'));
}

/**
 * Loads the repository's brand dictionary and canonical catalog (the tests
 * rely on its fictitious data) and returns variant ids by key.
 */
export async function seedCanonical(
  h: Harness,
  file: CanonicalFile = repoCanonicalFile(),
): Promise<Record<string, string>> {
  await loadBrandDictionaryFromPath(h.prisma, repoFile('brands.json'));
  await h.loader.load(file);
  return variantIds(h.prisma);
}

export async function variantIds(
  prisma: PrismaClient,
): Promise<Record<string, string>> {
  const rows = await prisma.canonicalVariant.findMany({
    select: { id: true, key: true },
  });
  return Object.fromEntries(rows.map((r) => [r.key, r.id]));
}

/** A staff account (verified email) and, optionally, the reviewer role. */
export async function createUser(
  prisma: PrismaClient,
  name: string,
  email = `${name.toLowerCase().replace(/\W+/g, '.')}@example.test`,
): Promise<{ id: string; email: string }> {
  const user = await prisma.user.create({
    data: { name, email, emailVerified: true },
  });
  return { id: user.id, email: user.email };
}

export async function publicationIdByExternalId(
  prisma: PrismaClient,
  externalId: string,
): Promise<string> {
  const row = await prisma.publication.findFirstOrThrow({
    where: { externalId },
  });
  return row.id;
}
