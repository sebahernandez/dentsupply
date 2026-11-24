import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { PrismaClient } from '@dentsupply/db';
import {
  CanonicalLoader,
  IngestionService,
  MatchingService,
  PrismaAuditLog,
  PrismaCatalogStore,
  loadBrandDictionaryFromPath,
  parseCanonicalFile,
  type FeedItem,
  type FeedStream,
  type PublicationFeed,
  type SourceInfo,
} from '@dentsupply/catalog';

const repoFile = (name: string) =>
  fileURLToPath(new URL(`../../../../data/catalog/${name}`, import.meta.url));

/** In-memory feed: drives the REAL ingestion service with fictitious items. */
export class InMemoryFeed implements PublicationFeed {
  constructor(private readonly items: FeedItem[]) {}
  async open(_source: SourceInfo): Promise<FeedStream> {
    const items = this.items;
    return {
      complete: true,
      async *batches() {
        yield items;
      },
    };
  }
}

export interface RawItem {
  id: string;
  title: string;
  brand?: string | null;
  sku?: string | null;
  gtin?: string | null;
  manufacturerCode?: string | null;
  url?: string | null;
  price?: string | number | null;
  currency?: string | null;
  priceIncludesTax?: boolean | null;
  stock?: string | number | null;
  shipping?: string | null;
  /** Explicit connector fields (Shopify, WooCommerce). */
  stockAvailability?: 'IN_STOCK' | 'OUT_OF_STOCK' | 'BACKORDER' | null;
  stockQuantity?: string | number | null;
  inventoryTracked?: boolean;
}

/** Builds a feed item the way the FILE_IMPORT connector maps a file record. */
export function feedItem(raw: RawItem): FeedItem {
  const tax = raw.priceIncludesTax;
  return {
    externalId: raw.id,
    sku: raw.sku ?? null,
    url:
      raw.url === undefined
        ? `https://tienda.example.test/p/${raw.id}`
        : raw.url,
    title: raw.title,
    brand: raw.brand === undefined ? 'Marca Ejemplo A' : raw.brand,
    price: raw.price === undefined ? '12990' : raw.price,
    currency: raw.currency === undefined ? 'CLP' : raw.currency,
    taxStatus:
      tax === true ? 'INCLUDED' : tax === false ? 'EXCLUDED' : 'UNKNOWN',
    stock: raw.stock === undefined ? 5 : raw.stock,
    shipping: raw.shipping ?? null,
    gtin: raw.gtin ?? null,
    manufacturerCode: raw.manufacturerCode ?? null,
    ...(raw.stockAvailability !== undefined
      ? { stockAvailability: raw.stockAvailability }
      : {}),
    ...(raw.stockQuantity !== undefined
      ? { stockQuantity: raw.stockQuantity }
      : {}),
    ...(raw.inventoryTracked !== undefined
      ? { inventoryTracked: raw.inventoryTracked }
      : {}),
    raw: { id: raw.id, title: raw.title },
  };
}

export interface SeededSource {
  supplierId: string;
  sourceId: string;
}

/**
 * Seeds the fictitious catalog through the real services of
 * @dentsupply/catalog (brand dictionary, canonical file, ingestion, matching).
 */
export class CatalogSeeder {
  private readonly ingestion: IngestionService;
  private readonly matching: MatchingService;
  private readonly loader: CanonicalLoader;
  private readonly published = new Map<string, Map<string, RawItem>>();

  constructor(private readonly prisma: PrismaClient) {
    const audit = new PrismaAuditLog(prisma);
    this.ingestion = new IngestionService({
      store: new PrismaCatalogStore(prisma),
      audit,
    });
    this.matching = new MatchingService({ prisma, audit });
    this.loader = new CanonicalLoader(prisma);
  }

  /** The repository's fictitious brands and canonical catalog. */
  async loadCanonical(): Promise<void> {
    await loadBrandDictionaryFromPath(this.prisma, repoFile('brands.json'));
    await this.loader.load(
      parseCanonicalFile(readFileSync(repoFile('canonical.json'), 'utf8')),
    );
  }

  async source(
    name: string,
    kind: 'ASSOCIATE' | 'EXTERNAL',
    supplierName = `Proveedor ${name}`,
    options: { isPrivateIntegration?: boolean } = {},
  ): Promise<SeededSource> {
    const supplier = await this.prisma.supplier.create({
      data: { name: supplierName, kind },
    });
    const source = await this.prisma.source.create({
      data: {
        supplierId: supplier.id,
        name,
        kind: 'FILE_IMPORT',
        isPrivateIntegration: options.isPrivateIntegration ?? false,
      },
    });
    return { supplierId: supplier.id, sourceId: source.id };
  }

  /**
   * Adds the items to the source's catalog and runs one COMPLETE sync of
   * everything published so far (a complete sync declares absent items
   * missing, so the feed must always carry the whole source), then classifies.
   */
  async publish(sourceId: string, items: RawItem[]): Promise<void> {
    const known = this.published.get(sourceId) ?? new Map<string, RawItem>();
    for (const item of items) known.set(item.id, item);
    this.published.set(sourceId, known);
    await this.ingestion.runSync(
      sourceId,
      new InMemoryFeed([...known.values()].map(feedItem)),
    );
    await this.matching.matchSource(sourceId);
  }
}

/** Fixed fictitious data used by the search e2e suites. */
export const SEEDED = {
  /** ASSOCIATE (paid) supplier. */
  associate: {
    flowA2: {
      id: 'da-flow-a2',
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
      sku: 'DA-FLOW-A2',
      gtin: '7800000000016',
    },
    otherLineA2: {
      id: 'da-otra-a2',
      title: 'Resina Otra Línea A2 jeringa 4 g',
      brand: 'Marca Ejemplo B',
      sku: 'DA-OTRA-A2',
    },
    anesthesia: {
      id: 'da-anest-2',
      title: 'Anestesia Ejemplo 2% caja 50 carpules 1,8 ml',
      sku: 'DA-ANEST-2',
    },
  },
  /** EXTERNAL supplier. */
  external: {
    flowA2: {
      id: 'te-flow-a2',
      title: 'Resina Ejemplo Flow A2 jeringa 4 g',
      sku: 'TE-100',
    },
    flowNoShade: {
      id: 'te-flow-x',
      title: 'Resina Ejemplo Flow jeringa 4 g',
      sku: 'TE-101',
    },
    /** POSSIBLE: the shade is not declared. No price, stock or shipping. */
    otherLineNoShade: {
      id: 'te-otra-x',
      title: 'Resina Otra Línea jeringa 4 g',
      brand: 'Marca Ejemplo B',
      sku: 'TE-102',
      price: null,
      stock: null,
    },
    gloves: {
      id: 'te-guantes',
      title: 'Guantes de nitrilo talla M caja 100',
      brand: null,
      sku: 'GUA-M-100',
    },
    cotton: {
      id: 'te-algodon',
      title: 'Algodón en rollos 500 g',
      brand: null,
      sku: 'ALG-500',
    },
  },
} as const;
