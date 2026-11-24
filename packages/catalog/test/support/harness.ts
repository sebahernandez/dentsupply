import { createPrismaClient, type PrismaClient } from '@dentsupply/db';
import {
  IngestionService,
  PrismaAuditLog,
  PrismaCatalogStore,
  RenormalizationService,
  SupplierSuspensionService,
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
  return {
    prisma,
    clock,
    store,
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
    'TRUNCATE TABLE suppliers, brands, brand_aliases, audit_events CASCADE',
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
