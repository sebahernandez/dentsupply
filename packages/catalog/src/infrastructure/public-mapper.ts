import type { ConnectorMapper } from '../domain/mapper.js';
import type { FeedItem, JsonValue, TaxStatus } from '../domain/types.js';

/**
 * The original of one publication of a public site (HU-033, HU-037): the
 * schema.org `Product` block exactly as the page declared it, with where it
 * came from. It is what gets stored, untouched, before anything is derived.
 *
 *   { source: 'json-ld' | 'microdata',
 *     pageUrl,            // the page that was requested (https, same domain)
 *     canonicalUrl,       // <link rel="canonical"> of the page, when valid
 *     variantKey,         // null for a page with one product; else the key
 *                         // that tells its products apart (sku, index...)
 *     product,            // the Product node (a variant of a ProductGroup is
 *                         // its own original)
 *     group }             // the ProductGroup without its variants, or null
 *
 * Microdata is stored in the same JSON-LD-like shape (`@type`, properties),
 * so one mapper reads both. Only structured data is ever read: nothing here
 * comes from free HTML.
 */
export interface PublicOriginal {
  source: 'json-ld' | 'microdata';
  pageUrl: string;
  canonicalUrl: string | null;
  variantKey: string | null;
  product: JsonValue;
  group: JsonValue | null;
}

type Obj = { [key: string]: JsonValue };

const asObject = (value: JsonValue | undefined): Obj | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value
    : null;

const asList = (value: JsonValue | undefined): JsonValue[] =>
  value === undefined || value === null
    ? []
    : Array.isArray(value)
      ? value
      : [value];

/** A text or number property, trimmed; `{ "@value": ... }` is unwrapped. */
function scalar(value: JsonValue | undefined): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = scalar(entry);
      if (found !== null) return found;
    }
    return null;
  }
  const object = asObject(value);
  return object ? scalar(object['@value']) : null;
}

/** `https://schema.org/InStock`, `schema:InStock` and `InStock` give `InStock`. */
function shortName(value: string): string {
  const cut = Math.max(
    value.lastIndexOf('/'),
    value.lastIndexOf(':'),
    value.lastIndexOf('#'),
  );
  return cut === -1 ? value : value.slice(cut + 1);
}

function typesOf(node: Obj): string[] {
  return asList(node['@type'])
    .filter((t): t is string => typeof t === 'string')
    .map(shortName);
}

function brandOf(node: Obj | null): string | null {
  if (!node) return null;
  for (const entry of asList(node.brand)) {
    const direct = scalar(entry);
    if (direct !== null && typeof entry === 'string') return direct;
    const named = scalar(asObject(entry)?.name);
    if (named !== null) return named;
  }
  return null;
}

/** First non-empty value among the identifier properties, as declared. */
function firstOf(node: Obj, keys: readonly string[]): string | null {
  for (const key of keys) {
    const found = scalar(node[key]);
    if (found !== null) return found;
  }
  return null;
}

const GTIN_KEYS = ['gtin', 'gtin14', 'gtin13', 'gtin12', 'gtin8'] as const;

type Availability = NonNullable<FeedItem['stockAvailability']>;
const AVAILABILITY: Record<string, Availability> = {
  instock: 'IN_STOCK',
  limitedavailability: 'IN_STOCK',
  outofstock: 'OUT_OF_STOCK',
  soldout: 'OUT_OF_STOCK',
  discontinued: 'OUT_OF_STOCK',
  backorder: 'BACKORDER',
  preorder: 'BACKORDER',
  presale: 'BACKORDER',
};

interface ReadOffer {
  price: string | number | null;
  currency: string | null;
  availability: string | null;
  tax: TaxStatus;
}

function taxOf(value: JsonValue | undefined): TaxStatus {
  if (value === true || scalar(value)?.toLowerCase() === 'true') {
    return 'INCLUDED';
  }
  if (value === false || scalar(value)?.toLowerCase() === 'false') {
    return 'EXCLUDED';
  }
  return 'UNKNOWN';
}

const priceValue = (value: JsonValue | undefined): string | number | null =>
  typeof value === 'number' || typeof value === 'string'
    ? value
    : (scalar(value) ?? null);

function readOffer(offer: Obj): ReadOffer {
  // WooCommerce and others repeat price, currency and tax in a
  // PriceSpecification; the first one is read only when the Offer says nothing.
  const specification = asObject(asList(offer.priceSpecification)[0]);
  let price = priceValue(offer.price);
  if (price === null && specification) price = priceValue(specification.price);
  if (price === null && typesOf(offer).includes('AggregateOffer')) {
    // A range ("from X") is not a price: only a degenerate one is.
    const low = scalar(offer.lowPrice);
    const high = scalar(offer.highPrice);
    if (low !== null && (high === null || high === low)) price = low;
  }
  const availability = scalar(offer.availability);
  return {
    price,
    currency:
      scalar(offer.priceCurrency) ?? scalar(specification?.priceCurrency),
    availability: availability === null ? null : shortName(availability),
    tax: taxOf(specification?.valueAddedTaxIncluded),
  };
}

/** The Offers of a product; an AggregateOffer is read through its own offers. */
function offersOf(product: Obj): ReadOffer[] {
  const result: ReadOffer[] = [];
  for (const entry of asList(product.offers)) {
    const offer = asObject(entry);
    if (!offer) continue;
    const inner = asList(offer.offers)
      .map(asObject)
      .filter((o): o is Obj => o !== null);
    if (typesOf(offer).includes('AggregateOffer') && inner.length > 0) {
      for (const o of inner) result.push(readOffer(o));
    } else {
      result.push(readOffer(offer));
    }
  }
  return result;
}

/** One value that every offer agrees on; null when they differ or are absent. */
function agreed<T>(values: (T | null)[]): T | null {
  if (values.length === 0) return null;
  const first = values[0] ?? null;
  return first !== null && values.every((v) => v === first) ? first : null;
}

/**
 * The price, currency, availability and tax of a product. Several offers are
 * only merged where they agree: different prices or availabilities (several
 * sellers, a price range) are never averaged or guessed, they become unknown.
 */
function summarize(offers: ReadOffer[]): ReadOffer {
  if (offers.length === 1) return offers[0] as ReadOffer;
  const prices = offers.map((o) => (o.price === null ? null : String(o.price)));
  const price = agreed(prices);
  return {
    price:
      price === null
        ? null
        : (offers.find((o) => String(o.price) === price)?.price ?? null),
    currency: agreed(offers.map((o) => o.currency)),
    availability: agreed(offers.map((o) => o.availability)),
    tax: agreed(offers.map((o) => o.tax)) ?? 'UNKNOWN',
  };
}

function sameSiteHttps(
  candidate: string | null,
  pageUrl: string,
): string | null {
  if (candidate === null) return null;
  try {
    const page = new URL(pageUrl);
    const url = new URL(candidate, page);
    return url.protocol === 'https:' && url.host === page.host
      ? url.href
      : null;
  } catch {
    return null;
  }
}

/**
 * Maps one public-site original to a FeedItem. Pure.
 *
 *  - one publication per Product node (a variant of a ProductGroup is its own
 *    publication); the external id is the page URL, plus `#<variantKey>` when
 *    the page has several products;
 *  - name -> title, brand (text or Brand.name), sku, gtin/gtin8/12/13/14 ->
 *    gtin, mpn -> manufacturerCode;
 *  - url: the product's own url, else the page's canonical, else the page,
 *    only when it is https on the SAME host as the page; otherwise the page;
 *  - price and currency exactly as the page wrote them (the ingestion reads
 *    them with the STRICT rule: "12.990" in CLP is unknown, never 12990);
 *  - availability -> a declared state (InStock, OutOfStock, BackOrder,
 *    PreOrder...), never a quantity and never confirmed: it is REPORTED.
 */
export function mapPublicItem(payload: JsonValue): FeedItem {
  const root = asObject(payload);
  if (!root) throw new Error('public original is not an object');
  const pageUrl = typeof root.pageUrl === 'string' ? root.pageUrl : null;
  const product = asObject(root.product);
  if (!pageUrl || !product) throw new Error('public original is incomplete');
  const group = asObject(root.group);
  const variantKey = scalar(root.variantKey);
  const canonical = scalar(root.canonicalUrl);

  const summary = summarize(offersOf(product));
  const availability = summary.availability;
  const url =
    sameSiteHttps(scalar(product.url), pageUrl) ??
    sameSiteHttps(canonical, pageUrl) ??
    pageUrl;

  return {
    externalId: variantKey === null ? pageUrl : `${pageUrl}#${variantKey}`,
    sku: scalar(product.sku),
    url,
    title: scalar(product.name) ?? scalar(group?.name),
    brand: brandOf(product) ?? brandOf(group),
    price: summary.price,
    currency: summary.currency,
    taxStatus: summary.tax,
    // The declaration verbatim (stockReported); the state is explicit.
    stock: availability,
    shipping: null,
    gtin: firstOf(product, GTIN_KEYS),
    manufacturerCode: scalar(product.mpn),
    stockAvailability:
      availability === null
        ? null
        : (AVAILABILITY[availability.toLowerCase()] ?? null),
    // Never a quantity and never confirmed (HU-035): REPORTED at most.
    stockQuantity: null,
    inventoryTracked: false,
    raw: payload,
  };
}

/** The PUBLIC mapper (HU-033, HU-037). Bump the version when its mapping changes. */
export const publicMapper: ConnectorMapper = {
  kind: 'PUBLIC',
  version: 'public@1',
  resources: ['products', 'inventory'],
  map: mapPublicItem,
};
