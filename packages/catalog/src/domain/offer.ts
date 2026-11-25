import { minorUnits, parseIsoCurrency } from './currency.js';
import { D, decimalToString } from './decimal.js';
import type { FeedItem, SourceKind, StockState, TaxStatus } from './types.js';

/** Offer values exactly as the source declares them (HU-028). */
export interface OfferValues {
  /** Exact price per pack as a decimal string; null = unknown. */
  price: string | null;
  /** ISO 4217 code; null when absent or not a valid ISO code. */
  currency: string | null;
  /** The currency text as declared, kept only when it is not a valid ISO code. */
  currencyDeclared: string | null;
  taxStatus: TaxStatus;
  stockReported: string | null;
  /** Availability as declared (never a derived presentation state). */
  stockState: StockState;
  /**
   * Exact quantity as a decimal string. Staff only: it must never reach a
   * professional or an anonymous visitor (HU-035).
   */
  stockQuantity: string | null;
  /** The source tracks inventory for this item. */
  inventoryTracked: boolean;
  /** Declared shipping; null means "to confirm with the supplier". */
  shipping: string | null;
}

/** Column capacity of offers.price: numeric(24, 6), at most 18 integer digits. */
const MAX_PRICE_DIGITS = 18 + 6;

export interface PriceAssessment {
  /** Exact decimal string, or null when unknown. */
  price: string | null;
  /**
   * True when the declared price cannot be read without guessing a format
   * (locale separators, symbols, more fractional digits than the currency
   * allows). The price is then unknown and the publication needs review.
   */
  ambiguous: boolean;
}

const UNKNOWN: PriceAssessment = { price: null, ambiguous: false };
const AMBIGUOUS: PriceAssessment = { price: null, ambiguous: true };

/**
 * How the declared price text must be read.
 *
 *  - STRICT (default; file imports and any unknown source): the text may be in
 *    a human format, so more fractional digits than the currency's ISO 4217
 *    minor units is ambiguous even when they are zeros: "12.000" in CLP may
 *    mean 12000 in Chilean format and is never read as 12.
 *  - MACHINE_DECIMAL (connectors that guarantee a machine decimal with a dot,
 *    never a locale format: Shopify `Money`, WooCommerce REST prices): extra
 *    fractional digits are accepted only when all are zeros ("12990.00" in CLP
 *    is 12990, "19.990" in USD is 19.99). In that format "12.000" really is 12.
 *    A non-zero digit beyond the minor units is still ambiguous, never rounded.
 */
export type PriceFormat = 'STRICT' | 'MACHINE_DECIMAL';

/** Source kinds whose connector guarantees machine-decimal prices. */
const MACHINE_DECIMAL_KINDS: ReadonlySet<SourceKind> = new Set([
  'SHOPIFY',
  'WOOCOMMERCE',
]);

/** The price format a source kind guarantees (STRICT when unknown). */
export function priceFormatOfKind(kind: SourceKind | null): PriceFormat {
  return kind !== null && MACHINE_DECIMAL_KINDS.has(kind)
    ? 'MACHINE_DECIMAL'
    : 'STRICT';
}

/**
 * Reads a declared price without ever guessing a format. Accepted: JSON
 * numbers and plain machine decimals ("12990", "19.99"). Anything else
 * (thousands separators, comma, spaces, symbols) is ambiguous. The fractional
 * digits must fit the currency's ISO 4217 minor units (see `PriceFormat` for
 * how zero digits are treated), so "12.990" in CLP (0 minor units) is
 * ambiguous, never 12.99 and never reinterpreted. Without a valid currency
 * only whole amounts are accepted. Absent, zero or negative prices are
 * plainly unknown.
 */
export function assessPrice(
  value: FeedItem['price'],
  currency: string | null,
  format: PriceFormat = 'STRICT',
): PriceAssessment {
  if (value === null || value === undefined) return UNKNOWN;
  let text: string;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return UNKNOWN;
    text = new D(value).toFixed();
  } else {
    const trimmed = value.trim();
    if (trimmed === '') return UNKNOWN;
    if (trimmed !== value || !/^-?\d+(\.\d+)?$/.test(trimmed)) return AMBIGUOUS;
    text = trimmed;
  }
  const price = new D(text);
  if (price.lte(0)) return UNKNOWN;
  const allowed = currency === null ? 0 : minorUnits(currency);
  // Fractional digits as written. decimal.js drops trailing zeros, so the
  // text (not the parsed value) decides in STRICT mode.
  const written = text.includes('.') ? text.length - text.indexOf('.') - 1 : 0;
  const tooManyDigits =
    format === 'MACHINE_DECIMAL'
      ? price.decimalPlaces() > allowed
      : written > allowed;
  if (tooManyDigits || price.precision(true) > MAX_PRICE_DIGITS) {
    return AMBIGUOUS;
  }
  return { price: decimalToString(price), ambiguous: false };
}

const IN_STOCK_WORDS = new Set([
  'in_stock',
  'instock',
  'in stock',
  'en stock',
  'disponible',
  'available',
]);
const OUT_OF_STOCK_WORDS = new Set([
  'out_of_stock',
  'outofstock',
  'out of stock',
  'sin stock',
  'agotado',
  'no disponible',
  'unavailable',
]);
const BACKORDER_WORDS = new Set([
  'backorder',
  'back_order',
  'back order',
  'on_backorder',
  'onbackorder',
  'on backorder',
  'preorder',
  'pre_order',
  'pre-order',
  'presale',
  'bajo pedido',
  'por encargo',
]);

/** Column capacity of offers.stockQuantity: numeric(24, 6). */
const MAX_QUANTITY_INTEGER_DIGITS = 18;

export interface ParsedStock {
  stockReported: string | null;
  stockState: StockState;
  /** Exact quantity (decimal string) when the declaration is a number. */
  stockQuantity: string | null;
}

const NO_STOCK: ParsedStock = {
  stockReported: null,
  stockState: 'UNKNOWN',
  stockQuantity: null,
};

function quantityOf(text: string): ParsedStock {
  const quantity = new D(text);
  const fits =
    quantity.decimalPlaces() <= 6 &&
    quantity.abs().floor().toFixed().length <= MAX_QUANTITY_INTEGER_DIGITS;
  return {
    stockReported: text,
    // Zero or negative is "sin stock", never a negative quantity (HU-035).
    stockState: quantity.gt(0) ? 'IN_STOCK' : 'OUT_OF_STOCK',
    stockQuantity: fits ? decimalToString(quantity) : null,
  };
}

/**
 * Stock as reported (verbatim text) and what can be read from it: the
 * availability, and the exact quantity when the declaration is a number.
 */
export function parseStock(value: FeedItem['stock']): ParsedStock {
  if (value === null || value === undefined) return NO_STOCK;
  if (typeof value === 'boolean') {
    return {
      stockReported: String(value),
      stockState: value ? 'IN_STOCK' : 'OUT_OF_STOCK',
      stockQuantity: null,
    };
  }
  if (typeof value === 'number') {
    return Number.isFinite(value)
      ? quantityOf(new D(value).toFixed())
      : NO_STOCK;
  }
  const text = value.trim();
  if (text === '') return NO_STOCK;
  if (/^-?\d+(\.\d+)?$/.test(text)) return quantityOf(text);
  const lowered = text.toLowerCase();
  const word = (stockState: StockState): ParsedStock => ({
    stockReported: text,
    stockState,
    stockQuantity: null,
  });
  if (IN_STOCK_WORDS.has(lowered)) return word('IN_STOCK');
  if (OUT_OF_STOCK_WORDS.has(lowered)) return word('OUT_OF_STOCK');
  if (BACKORDER_WORDS.has(lowered)) return word('BACKORDER');
  return word('UNKNOWN');
}

/**
 * Stock of a feed item: explicit availability/quantity (read separately by a
 * connector) win over the free `stock` declaration.
 */
export function stockFromItem(
  item: Pick<
    FeedItem,
    'stock' | 'stockAvailability' | 'stockQuantity' | 'inventoryTracked'
  >,
): ParsedStock & { inventoryTracked: boolean } {
  const explicitQuantity =
    item.stockQuantity !== undefined && item.stockQuantity !== null
      ? parseStock(item.stockQuantity)
      : null;
  const base =
    explicitQuantity && explicitQuantity.stockQuantity !== null
      ? explicitQuantity
      : parseStock(item.stock);
  let stockState = base.stockState;
  if (item.stockAvailability) {
    stockState = item.stockAvailability;
    // A tracked quantity of zero or less is out of stock unless the item can
    // be ordered anyway.
    if (
      base.stockQuantity !== null &&
      new D(base.stockQuantity).lte(0) &&
      stockState === 'IN_STOCK'
    ) {
      stockState = 'OUT_OF_STOCK';
    }
  }
  return {
    stockReported: base.stockReported,
    stockState,
    stockQuantity: base.stockQuantity,
    inventoryTracked: item.inventoryTracked ?? base.stockQuantity !== null,
  };
}

/** Derives the offer values of a feed item without completing anything. */
export function offerValuesFromItem(
  item: FeedItem,
  format: PriceFormat = 'STRICT',
): OfferValues {
  return offerFromItem(item, format).values;
}

/** Offer values plus whether the declared price was ambiguous (HU-028). */
export function offerFromItem(
  item: FeedItem,
  format: PriceFormat = 'STRICT',
): {
  values: OfferValues;
  priceAmbiguous: boolean;
} {
  const declaredCurrency =
    typeof item.currency === 'string' && item.currency.trim() !== ''
      ? item.currency.trim()
      : null;
  const currency = parseIsoCurrency(declaredCurrency);
  const shipping =
    typeof item.shipping === 'string' && item.shipping.trim() !== ''
      ? item.shipping.trim()
      : null;
  const assessed = assessPrice(item.price, currency, format);
  return {
    priceAmbiguous: assessed.ambiguous,
    values: {
      price: assessed.price,
      currency,
      currencyDeclared:
        declaredCurrency !== null && currency === null
          ? declaredCurrency
          : null,
      taxStatus: item.taxStatus,
      shipping,
      ...stockFromItem(item),
    },
  };
}

/**
 * Price per unit: the pack price divided by the units per pack in a single
 * division, with no intermediate rounding. Null when either is unknown.
 */
export function pricePerUnit(
  price: string | null,
  unitsPerPack: number | null,
): string | null {
  if (price === null || unitsPerPack === null || unitsPerPack <= 0) return null;
  return decimalToString(new D(price).div(unitsPerPack));
}

export interface Money {
  amount: string;
  currency: string | null;
}

export class CurrencyMismatchError extends Error {
  constructor(
    readonly left: string | null,
    readonly right: string | null,
  ) {
    super(
      `Cannot compare prices in different or unknown currencies: ${left ?? '?'} vs ${right ?? '?'}`,
    );
    this.name = 'CurrencyMismatchError';
  }
}

/**
 * Compares two prices. Prices are never converted: if the currencies differ,
 * or either is unknown, the comparison is refused.
 */
export function comparePrices(left: Money, right: Money): -1 | 0 | 1 {
  if (
    left.currency === null ||
    right.currency === null ||
    left.currency !== right.currency
  ) {
    throw new CurrencyMismatchError(left.currency, right.currency);
  }
  return new D(left.amount).comparedTo(new D(right.amount)) as -1 | 0 | 1;
}

const sameQuantity = (a: string | null, b: string | null): boolean =>
  a === b || (a !== null && b !== null && new D(a).eq(b));

/** True when a change of price, currency, tax or stock must be recorded. */
export function offerValuesChanged(
  previous: OfferValues,
  next: OfferValues,
): boolean {
  const samePrice =
    previous.price === next.price ||
    (previous.price !== null &&
      next.price !== null &&
      new D(previous.price).eq(next.price));
  return !(
    samePrice &&
    previous.currency === next.currency &&
    previous.taxStatus === next.taxStatus &&
    previous.stockReported === next.stockReported &&
    previous.stockState === next.stockState &&
    previous.inventoryTracked === next.inventoryTracked &&
    sameQuantity(previous.stockQuantity, next.stockQuantity)
  );
}
