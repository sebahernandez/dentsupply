import type { ConnectorMapper } from '../domain/mapper.js';
import type { FeedItem, JsonValue } from '../domain/types.js';

/**
 * The original of one WooCommerce publication (HU-037), exactly the JSON the
 * REST API (`wc/v3`) returned, grouped with the store settings it was read
 * under:
 *
 *   { store: { currency, origin },
 *     product: { id, name, permalink, sku, price, regular_price, type, status,
 *                manage_stock, stock_quantity, stock_status, backorders,
 *                global_unique_id, brands, meta_data, ... },
 *     variation: null | { id, permalink, sku, price, regular_price,
 *                manage_stock, stock_quantity, stock_status, backorders,
 *                attributes, global_unique_id, meta_data, ... } }
 *
 * A simple product has `variation: null`; every variation of a variable
 * product is its own original. Fields the mapper does not use stay in the
 * original for future mappings.
 */
type Json = Record<string, JsonValue>;

const asObject = (value: JsonValue | undefined): Json | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value
    : null;

const text = (value: JsonValue | undefined): string | null => {
  if (typeof value === 'number') return String(value);
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

/** Meta keys under which common GTIN plugins store the barcode. */
const GTIN_META_KEYS = [
  '_global_unique_id',
  '_wc_gla_gtin',
  '_wc_pinterest_gtin',
  '_wpm_gtin_code',
  '_gtin',
  '_ean',
];

function metaValue(source: Json | null, keys: string[]): string | null {
  const list = source?.meta_data;
  if (!Array.isArray(list)) return null;
  for (const key of keys) {
    for (const entry of list) {
      const meta = asObject(entry);
      if (meta && meta.key === key) {
        const value = text(meta.value);
        if (value) return value;
      }
    }
  }
  return null;
}

function gtinOf(...sources: (Json | null)[]): string | null {
  for (const source of sources) {
    const direct = text(source?.global_unique_id);
    if (direct) return direct;
    const meta = metaValue(source, GTIN_META_KEYS);
    if (meta) return meta;
  }
  return null;
}

const toNumber = (value: JsonValue | undefined): number | null => {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && /^-?\d+(\.\d+)?$/.test(value.trim())) {
    return Number(value);
  }
  return null;
};

/**
 * Maps one WooCommerce product or variation to a FeedItem. Pure.
 *
 *  - one publication per simple product or per variation (external id = its
 *    WordPress id); a variable product itself carries no price and is never
 *    mapped on its own;
 *  - price: the current price string of the API (`price`, which already is
 *    the sale price while a sale runs; `regular_price` when empty) in the
 *    store currency. WooCommerce stores the raw value, so "12990" and
 *    "12990.00" are both seen; the ingestion reads it as a machine decimal
 *    and rejects any non-zero digit beyond the currency's minor units;
 *  - stock: `manage_stock` true gives the quantity (CONFIRMED); false gives
 *    only `stock_status` (instock, outofstock, onbackorder), which is a
 *    declaration without a verifiable quantity (REPORTED). A variation that
 *    inherits the stock management of its parent reads the parent's.
 */
export function mapWooCommerceItem(payload: JsonValue): FeedItem {
  const root = asObject(payload);
  if (!root) throw new Error('WooCommerce original is not an object');
  const store = asObject(root.store);
  const product = asObject(root.product);
  const variation = asObject(root.variation);
  if (!product) throw new Error('WooCommerce original is incomplete');

  const item = variation ?? product;
  const externalId = text(item.id);

  const productName = text(product.name);
  let title = productName;
  if (variation && productName) {
    const options = Array.isArray(variation.attributes)
      ? variation.attributes
          .map((a) => text(asObject(a)?.option))
          .filter((o): o is string => o !== null)
      : [];
    if (options.length > 0) title = `${productName} - ${options.join(' / ')}`;
  }

  const brands = Array.isArray(product.brands) ? product.brands : [];
  const brand = text(asObject(brands[0])?.name);

  const price = text(item.price) ?? text(item.regular_price);

  // "parent" (variations): stock is managed by the variable product.
  const inherits = variation !== null && variation.manage_stock === 'parent';
  const stockSource = inherits ? product : item;
  const managed = stockSource.manage_stock === true;
  const quantity = managed ? toNumber(stockSource.stock_quantity) : null;
  const statusSource = inherits ? product : item;
  const stockStatus = text(statusSource.stock_status);
  const backorders = text(stockSource.backorders ?? product.backorders);

  let stockAvailability: FeedItem['stockAvailability'] = null;
  let stockQuantity: number | null = null;
  if (managed && quantity !== null) {
    stockQuantity = quantity;
    stockAvailability =
      quantity > 0
        ? 'IN_STOCK'
        : backorders === 'yes' || backorders === 'notify'
          ? 'BACKORDER'
          : 'OUT_OF_STOCK';
  } else if (stockStatus === 'instock') {
    stockAvailability = 'IN_STOCK';
  } else if (stockStatus === 'outofstock') {
    stockAvailability = 'OUT_OF_STOCK';
  } else if (stockStatus === 'onbackorder') {
    stockAvailability = 'BACKORDER';
  }

  return {
    externalId,
    sku: text(item.sku),
    url: text(item.permalink) ?? text(product.permalink),
    title,
    brand,
    price,
    currency: text(store?.currency),
    // The REST prices do not say whether they include tax: unknown.
    taxStatus: 'UNKNOWN',
    stock: null,
    shipping: null,
    gtin: gtinOf(variation, product),
    stockAvailability,
    stockQuantity,
    inventoryTracked: managed && stockQuantity !== null,
    raw: payload,
  };
}

/** The WOOCOMMERCE mapper (HU-037). Bump the version when its mapping changes. */
export const woocommerceMapper: ConnectorMapper = {
  kind: 'WOOCOMMERCE',
  version: 'woocommerce@1',
  resources: ['products', 'inventory'],
  map: mapWooCommerceItem,
};
