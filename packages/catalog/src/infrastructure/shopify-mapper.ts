import type { ConnectorMapper } from '../domain/mapper.js';
import type { FeedItem, JsonValue } from '../domain/types.js';

/**
 * The original of one Shopify variant (HU-037), exactly the GraphQL nodes the
 * connector received, grouped under the product and shop they belong to:
 *
 *   { shop: { currencyCode, myshopifyDomain },
 *     product: { id, title, handle, vendor, status, onlineStoreUrl },
 *     variant: { id, title, sku, barcode, price, inventoryQuantity,
 *                inventoryPolicy, inventoryItem: { id, tracked } } }
 *
 * Fields the mapper does not use stay in the original for future mappings.
 */
type Json = Record<string, JsonValue>;

const asObject = (value: JsonValue | undefined): Json | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value
    : null;

const text = (value: JsonValue | undefined): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

/** Shopify titles the only variant of a product without options this way. */
const DEFAULT_VARIANT_TITLE = 'Default Title';

/**
 * Maps one Shopify variant to a FeedItem. Pure.
 *
 *  - one publication per variant (external id = variant GID);
 *  - price: the decimal string Shopify returns, in the shop's currency (the
 *    ingestion validates it against the ISO 4217 minor units, so "12990.5" in
 *    CLP is flagged ambiguous instead of being guessed);
 *  - stock: a tracked item gives its quantity (CONFIRMED); an untracked one
 *    only says it can be sold (REPORTED). A product that is not ACTIVE
 *    (draft or archived) is out of stock. A tracked item without stock is
 *    "bajo pedido" when Shopify lets it be ordered anyway.
 */
export function mapShopifyVariant(payload: JsonValue): FeedItem {
  const root = asObject(payload);
  if (!root) throw new Error('Shopify original is not an object');
  const shop = asObject(root.shop);
  const product = asObject(root.product);
  const variant = asObject(root.variant);
  if (!product || !variant) throw new Error('Shopify original is incomplete');

  const productTitle = text(product.title);
  const variantTitle = text(variant.title);
  const title =
    productTitle === null
      ? null
      : variantTitle === null || variantTitle === DEFAULT_VARIANT_TITLE
        ? productTitle
        : `${productTitle} - ${variantTitle}`;

  const variantId = text(variant.id);
  const handle = text(product.handle);
  const shopDomain = text(shop?.myshopifyDomain);
  const base =
    text(product.onlineStoreUrl) ??
    (shopDomain && handle
      ? `https://${shopDomain}/products/${encodeURIComponent(handle)}`
      : null);
  const legacyId = variantId?.match(/\/(\d+)$/)?.[1];
  const url = base && legacyId ? `${base}?variant=${legacyId}` : base;

  const inventoryItem = asObject(variant.inventoryItem);
  const tracked = inventoryItem?.tracked === true;
  const quantity = variant.inventoryQuantity;
  const sellable = text(product.status) === 'ACTIVE';

  let stockAvailability: FeedItem['stockAvailability'];
  let stockQuantity: number | null = null;
  if (!sellable) {
    stockAvailability = 'OUT_OF_STOCK';
  } else if (tracked && typeof quantity === 'number') {
    stockQuantity = quantity;
    stockAvailability =
      quantity > 0
        ? 'IN_STOCK'
        : variant.inventoryPolicy === 'CONTINUE'
          ? 'BACKORDER'
          : 'OUT_OF_STOCK';
  } else {
    stockAvailability = 'IN_STOCK';
  }

  return {
    externalId: variantId,
    sku: text(variant.sku),
    url,
    title,
    brand: text(product.vendor),
    price: text(variant.price),
    currency: text(shop?.currencyCode),
    // Shopify does not say here whether prices include tax: unknown.
    taxStatus: 'UNKNOWN',
    stock: null,
    shipping: null,
    gtin: text(variant.barcode),
    stockAvailability,
    stockQuantity,
    inventoryTracked: tracked && stockQuantity !== null,
    raw: payload,
  };
}

/** The SHOPIFY mapper (HU-037). Bump the version when its mapping changes. */
export const shopifyMapper: ConnectorMapper = {
  kind: 'SHOPIFY',
  version: 'shopify@1',
  resources: ['products', 'inventory'],
  map: mapShopifyVariant,
};
