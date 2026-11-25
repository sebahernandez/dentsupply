import {
  MappedFeed,
  shopifyMapper,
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
import {
  PRODUCTS_PAGE_SIZE,
  SHOPIFY_API_VERSION,
  VARIANTS_PAGE_SIZE,
} from './constants.js';
import type { ShopifyCredentialService } from './credentials.js';
import {
  ShopifyGraphqlClient,
  graphqlEndpoint,
  type GraphqlClientOptions,
} from './graphql-client.js';
import {
  INVENTORY_ITEM_PRODUCT_QUERY,
  PRODUCTS_PAGE_QUERY,
  PRODUCT_QUERY,
  VARIANTS_PAGE_QUERY,
} from './operations.js';

interface PageInfo {
  hasNextPage: boolean;
  endCursor: string | null;
}
interface VariantNode {
  id: string;
  [key: string]: unknown;
}
interface ProductNode {
  id: string;
  variants: { pageInfo: PageInfo; nodes: VariantNode[] };
  [key: string]: unknown;
}
interface ShopNode {
  currencyCode: string;
  myshopifyDomain: string;
}

export interface ShopifyConnectorDeps {
  credentials: ShopifyCredentialService;
  egress: EgressClient;
  mapper?: ConnectorMapper;
  graphql?: GraphqlClientOptions;
}

type Json = RawRecord['payload'];

/** The original of every variant of a product, as the API returned it. */
function variantRecords(
  shop: ShopNode,
  product: ProductNode,
  variants: VariantNode[],
  endpoint: string,
  fetchedAt: Date,
): RawRecord[] {
  const { variants: _variants, ...productFields } = product;
  return variants.map((variant) => ({
    payload: {
      shop: {
        currencyCode: shop.currencyCode,
        myshopifyDomain: shop.myshopifyDomain,
      },
      product: productFields,
      variant,
    } as unknown as Json,
    endpoint,
    apiVersion: SHOPIFY_API_VERSION,
    fetchedAt,
  }));
}

/** Every remaining page of the variants of one product. */
async function* moreVariants(
  client: ShopifyGraphqlClient,
  product: ProductNode,
): AsyncGenerator<VariantNode[]> {
  let { hasNextPage, endCursor } = product.variants.pageInfo;
  while (hasNextPage) {
    const data = await client.query<{
      product: {
        variants: { pageInfo: PageInfo; nodes: VariantNode[] };
      } | null;
    }>(VARIANTS_PAGE_QUERY, {
      productId: product.id,
      first: VARIANTS_PAGE_SIZE,
      after: endCursor,
    });
    if (!data.product) return;
    yield data.product.variants.nodes;
    ({ hasNextPage, endCursor } = data.product.variants.pageInfo);
  }
}

/**
 * Originals of the WHOLE shop (HU-031, HU-037): products -> variants through
 * cursor pagination. Pages are read lazily, so a large catalog is never held
 * in memory; a failure while paging throws and the run is retried by the
 * queue. The feed is complete only when every page was read.
 */
class ShopifyFullRawFeed implements RawFeed {
  constructor(
    private readonly deps: ShopifyConnectorDeps,
    private readonly source: SourceInfo,
  ) {}

  async open(): Promise<RawFeedStream> {
    const { shop, accessToken } = await this.deps.credentials.accessTokenFor(
      this.source,
    );
    const client = new ShopifyGraphqlClient(
      this.deps.egress,
      shop,
      accessToken,
      this.deps.graphql,
    );
    const endpoint = graphqlEndpoint(shop);
    let complete = false;
    return {
      get complete() {
        return complete;
      },
      async *batches() {
        let after: string | null = null;
        for (;;) {
          const data: {
            shop: ShopNode;
            products: { pageInfo: PageInfo; nodes: ProductNode[] };
          } = await client.query(PRODUCTS_PAGE_QUERY, {
            first: PRODUCTS_PAGE_SIZE,
            after,
            variantsFirst: VARIANTS_PAGE_SIZE,
          });
          const fetchedAt = new Date();
          for (const product of data.products.nodes) {
            yield variantRecords(
              data.shop,
              product,
              product.variants.nodes,
              endpoint,
              fetchedAt,
            );
            for await (const more of moreVariants(client, product)) {
              yield variantRecords(
                data.shop,
                product,
                more,
                endpoint,
                new Date(),
              );
            }
          }
          if (!data.products.pageInfo.hasNextPage) break;
          after = data.products.pageInfo.endCursor;
        }
        complete = true;
      },
      report: (): FeedReport => ({ itemErrors: [], unreadablePages: 0 }),
    };
  }
}

/** What a single-product read found, for the caller that reconciles variants. */
export interface ProductReadResult {
  /** Null when an inventory item no longer maps to any product. */
  productId: string | null;
  /** False when the product does not exist any more (deleted). */
  found: boolean;
  seenVariantIds: string[];
}

/**
 * Originals of ONE product, read from the API after a webhook (the payload is
 * only a hint): by product GID, or by inventory item GID (resolved to its
 * product first). The feed is never complete: it can only add or change.
 */
export class ShopifyProductRawFeed implements RawFeed {
  readonly result: ProductReadResult = {
    productId: null,
    found: false,
    seenVariantIds: [],
  };

  constructor(
    private readonly deps: ShopifyConnectorDeps,
    private readonly source: SourceInfo,
    private readonly target: {
      kind: 'PRODUCT' | 'INVENTORY_ITEM';
      resourceId: string;
    },
  ) {}

  async open(): Promise<RawFeedStream> {
    const { shop, accessToken } = await this.deps.credentials.accessTokenFor(
      this.source,
    );
    const client = new ShopifyGraphqlClient(
      this.deps.egress,
      shop,
      accessToken,
      this.deps.graphql,
    );
    const endpoint = graphqlEndpoint(shop);
    const { target, result } = this;
    return {
      complete: false,
      async *batches() {
        let productId: string | null = target.resourceId;
        if (target.kind === 'INVENTORY_ITEM') {
          const found = await client.query<{
            inventoryItem: {
              variants: { nodes: { product: { id: string } }[] };
            } | null;
          }>(INVENTORY_ITEM_PRODUCT_QUERY, { id: target.resourceId });
          productId =
            found.inventoryItem?.variants.nodes[0]?.product.id ?? null;
        }
        result.productId = productId;
        if (productId === null) return;
        const data = await client.query<{
          shop: ShopNode;
          product: ProductNode | null;
        }>(PRODUCT_QUERY, { id: productId, variantsFirst: VARIANTS_PAGE_SIZE });
        if (!data.product) return;
        result.found = true;
        const fetchedAt = new Date();
        const seen = (variants: VariantNode[]) =>
          result.seenVariantIds.push(...variants.map((v) => v.id));
        seen(data.product.variants.nodes);
        yield variantRecords(
          data.shop,
          data.product,
          data.product.variants.nodes,
          endpoint,
          fetchedAt,
        );
        for await (const more of moreVariants(client, data.product)) {
          seen(more);
          yield variantRecords(
            data.shop,
            data.product,
            more,
            endpoint,
            new Date(),
          );
        }
      },
    };
  }
}

/**
 * The SHOPIFY connector the executor calls for a full reconciliation (HU-031):
 * originals through the GraphQL Admin API (SSRF-safe egress), mapped by the
 * versioned Shopify mapper into FeedItems.
 */
export class ShopifyConnector implements SyncConnector {
  private readonly mapper: ConnectorMapper;

  constructor(private readonly deps: ShopifyConnectorDeps) {
    this.mapper = deps.mapper ?? shopifyMapper;
  }

  createFeed(source: SourceInfo, _context: ConnectorContext): PublicationFeed {
    return new MappedFeed(
      new ShopifyFullRawFeed(this.deps, source),
      this.mapper,
    );
  }

  /** The feed of a single-product refresh, plus what it read. */
  createProductFeed(
    source: SourceInfo,
    target: { kind: 'PRODUCT' | 'INVENTORY_ITEM'; resourceId: string },
  ): { feed: PublicationFeed; raw: ShopifyProductRawFeed } {
    const raw = new ShopifyProductRawFeed(this.deps, source, target);
    return { feed: new MappedFeed(raw, this.mapper), raw };
  }
}
