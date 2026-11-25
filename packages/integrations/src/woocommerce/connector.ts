import type { PrismaClient } from '@dentsupply/db';
import {
  MappedFeed,
  woocommerceMapper,
  type ConnectorContext,
  type ConnectorMapper,
  type FeedReport,
  type PublicationFeed,
  type RawFeed,
  type RawFeedStream,
  type RawRecord,
  type SourceInfo,
  type SyncConnector,
} from '@dentsupply/catalog';
import type { EgressClient } from '@dentsupply/egress';
import { WATERMARK_OVERLAP_MS, WOOCOMMERCE_API_VERSION } from './constants.js';
import type { WooCommerceCredentialService } from './credentials.js';
import { WooRestClient, restEndpoint } from './rest-client.js';

export interface WooCommerceConnectorDeps {
  prisma: PrismaClient;
  credentials: WooCommerceCredentialService;
  egress: EgressClient;
  mapper?: ConnectorMapper;
  timeoutMs?: number;
}

type Json = RawRecord['payload'];
type Item = Record<string, unknown>;

const asItem = (value: unknown): Item | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Item)
    : null;

/**
 * `modified_after` for an incremental read: the start of the last successful
 * run, minus a small overlap, as a GMT ISO 8601 instant. The store compares
 * it with `date_modified_gmt` (`dates_are_gmt=true`), so the store's own
 * timezone setting is irrelevant.
 */
export function modifiedAfterParam(watermark: Date): string {
  return new Date(watermark.getTime() - WATERMARK_OVERLAP_MS)
    .toISOString()
    .slice(0, 19);
}

/**
 * Start of the last successful run (FULL or INCREMENTAL) of a source, or null
 * when there is none (the first read then takes everything). A failed or
 * partial run never moves the watermark, so what it missed is read again.
 */
export async function lastSuccessfulRunStart(
  prisma: PrismaClient,
  sourceId: string,
): Promise<Date | null> {
  const run = await prisma.syncRun.findFirst({
    where: {
      sourceId,
      status: 'COMPLETED',
      scope: { in: ['FULL', 'INCREMENTAL'] },
    },
    orderBy: [{ startedAt: 'desc' }, { id: 'desc' }],
    select: { startedAt: true },
  });
  return run?.startedAt ?? null;
}

/**
 * Originals of a store (HU-032, HU-037): products (published only) through
 * page pagination; every variation of a variable product is its own original.
 * Pages are read lazily, so a large catalog is never held in memory. The feed
 * is complete only when every page was read AND the run was not incremental.
 */
class WooCommerceRawFeed implements RawFeed {
  constructor(
    private readonly deps: WooCommerceConnectorDeps,
    private readonly source: SourceInfo,
    private readonly modifiedAfter: string | null,
    private readonly incremental: boolean,
  ) {}

  async open(): Promise<RawFeedStream> {
    const keys = await this.deps.credentials.keysFor(this.source);
    const client = new WooRestClient(
      this.deps.egress,
      keys.origin,
      keys,
      this.deps.timeoutMs,
    );
    // Once per run, before any item is read.
    const currency = await client.currency();
    const store = { currency, origin: keys.origin };
    const { modifiedAfter, incremental } = this;
    let complete = false;
    const record = (
      product: Item,
      variation: Item | null,
      endpoint: string,
      fetchedAt: Date,
    ): RawRecord => ({
      payload: { store, product, variation } as unknown as Json,
      endpoint,
      apiVersion: WOOCOMMERCE_API_VERSION,
      fetchedAt,
    });
    return {
      get complete() {
        return complete;
      },
      async *batches() {
        const query: Record<string, string | number | boolean> = {
          status: 'publish',
          orderby: 'id',
          order: 'asc',
          ...(modifiedAfter
            ? { modified_after: modifiedAfter, dates_are_gmt: true }
            : {}),
        };
        const productsEndpoint = restEndpoint(keys.origin, '/products');
        for await (const page of client.pages('/products', query)) {
          const fetchedAt = new Date();
          const records: RawRecord[] = [];
          for (const entry of page) {
            const product = asItem(entry);
            if (!product) continue;
            if (product.type === 'simple') {
              records.push(record(product, null, productsEndpoint, fetchedAt));
            } else if (product.type === 'variable') {
              const id = String(product.id);
              const endpoint = restEndpoint(
                keys.origin,
                `/products/${id}/variations`,
              );
              for await (const variations of client.pages(
                `/products/${encodeURIComponent(id)}/variations`,
              )) {
                for (const v of variations) {
                  const variation = asItem(v);
                  // Only variations that are for sale are publications.
                  if (variation && variation.status === 'publish') {
                    records.push(
                      record(product, variation, endpoint, new Date()),
                    );
                  }
                }
              }
            }
            // Grouped and external products have no price of their own.
          }
          if (records.length > 0) yield records;
        }
        // An incremental read never saw the whole store: nothing may be
        // declared missing from it.
        complete = !incremental;
      },
      report: (): FeedReport => ({ itemErrors: [], unreadablePages: 0 }),
    };
  }
}

/**
 * The WOOCOMMERCE connector the executor calls (HU-032): hourly incremental
 * reads (only what was modified since the last successful run) and the daily
 * full reconciliation, through the REST API and the SSRF-safe egress client,
 * mapped by the versioned `woocommerce@1` mapper.
 */
export class WooCommerceConnector implements SyncConnector {
  private readonly mapper: ConnectorMapper;

  constructor(private readonly deps: WooCommerceConnectorDeps) {
    this.mapper = deps.mapper ?? woocommerceMapper;
  }

  async createFeed(
    source: SourceInfo,
    context: ConnectorContext,
  ): Promise<PublicationFeed> {
    const incremental = context.scope === 'INCREMENTAL';
    let modifiedAfter: string | null = null;
    if (incremental) {
      const watermark = await lastSuccessfulRunStart(
        this.deps.prisma,
        source.id,
      );
      modifiedAfter = watermark ? modifiedAfterParam(watermark) : null;
    }
    return new MappedFeed(
      new WooCommerceRawFeed(this.deps, source, modifiedAfter, incremental),
      this.mapper,
    );
  }
}
