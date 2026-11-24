import { minorUnits, parseIsoCurrency } from './currency.js';
import { D, decimalToString } from './decimal.js';
import type { FeedItem, StockState, TaxStatus } from './types.js';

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
  stockState: StockState;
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
 * Reads a declared price without ever guessing a format. Accepted: JSON
 * numbers and plain machine decimals ("12990", "19.99"). Anything else
 * (thousands separators, comma, spaces, symbols) is ambiguous. The fractional
 * digits must fit the currency's ISO 4217 minor units, so "12.990" in CLP
 * (0 minor units) is ambiguous, never 12.99 and never reinterpreted. Without
 * a valid currency only whole amounts are accepted. Absent, zero or negative
 * prices are plainly unknown.
 */
export function assessPrice(
  value: FeedItem['price'],
  currency: string | null,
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
  if (
    price.decimalPlaces() > allowed ||
    price.precision(true) > MAX_PRICE_DIGITS
  ) {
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

/** Stock as reported (verbatim text) and the state that can be read from it. */
export function parseStock(value: FeedItem['stock']): {
  stockReported: string | null;
  stockState: StockState;
} {
  if (value === null || value === undefined) {
    return { stockReported: null, stockState: 'UNKNOWN' };
  }
  if (typeof value === 'boolean') {
    return {
      stockReported: String(value),
      stockState: value ? 'IN_STOCK' : 'OUT_OF_STOCK',
    };
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value))
      return { stockReported: null, stockState: 'UNKNOWN' };
    return {
      stockReported: String(value),
      stockState: value > 0 ? 'IN_STOCK' : 'OUT_OF_STOCK',
    };
  }
  const text = value.trim();
  if (text === '') return { stockReported: null, stockState: 'UNKNOWN' };
  if (/^-?\d+$/.test(text)) {
    return {
      stockReported: text,
      stockState: Number(text) > 0 ? 'IN_STOCK' : 'OUT_OF_STOCK',
    };
  }
  const lowered = text.toLowerCase();
  if (IN_STOCK_WORDS.has(lowered))
    return { stockReported: text, stockState: 'IN_STOCK' };
  if (OUT_OF_STOCK_WORDS.has(lowered)) {
    return { stockReported: text, stockState: 'OUT_OF_STOCK' };
  }
  return { stockReported: text, stockState: 'UNKNOWN' };
}

/** Derives the offer values of a feed item without completing anything. */
export function offerValuesFromItem(item: FeedItem): OfferValues {
  return offerFromItem(item).values;
}

/** Offer values plus whether the declared price was ambiguous (HU-028). */
export function offerFromItem(item: FeedItem): {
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
  const assessed = assessPrice(item.price, currency);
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
      ...parseStock(item.stock),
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
    previous.stockState === next.stockState
  );
}
