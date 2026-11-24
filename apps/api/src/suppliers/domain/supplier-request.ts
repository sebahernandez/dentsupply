import type { SupplierPlatform } from '@dentsupply/db';

export const SUPPLIER_PLATFORMS: readonly SupplierPlatform[] = [
  'SHOPIFY',
  'WOOCOMMERCE',
  'OTHER',
  'NONE',
];

/**
 * Validates and normalizes the contact phone of a request: digits with an
 * optional leading "+", spaces, dashes and parentheses; 8 to 15 digits.
 * Stored trimmed, with runs of spaces collapsed.
 */
export function normalizePhone(input: string): string | null {
  const value = input.trim().replace(/\s+/g, ' ');
  if (!/^\+?[\d\s()-]+$/.test(value)) return null;
  const digits = value.replace(/\D/g, '');
  return digits.length >= 8 && digits.length <= 15 ? value : null;
}

/** An https URL with a real host; normalized by the URL parser. */
export function normalizeHttpsUrl(input: string): string | null {
  let url: URL;
  try {
    url = new URL(input.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (!url.hostname.includes('.') || url.username || url.password) return null;
  return url.toString();
}
