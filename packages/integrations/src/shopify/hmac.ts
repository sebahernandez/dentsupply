import { createHmac, timingSafeEqual } from 'node:crypto';

/** Constant-time equality of two strings (false when the lengths differ). */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * Verifies the `hmac` of the OAuth callback: the remaining query parameters,
 * sorted by name and joined as `k=v&k=v`, signed with the app's client secret
 * (HMAC-SHA256, hex). A repeated parameter (an array) is never valid.
 */
export function verifyOAuthCallbackHmac(
  query: Record<string, unknown>,
  secret: string,
): boolean {
  const received = query.hmac;
  if (typeof received !== 'string' || received === '') return false;
  const entries: [string, string][] = [];
  for (const [key, value] of Object.entries(query)) {
    if (key === 'hmac') continue;
    if (typeof value !== 'string') return false;
    entries.push([key, value]);
  }
  const message = entries
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
  const expected = createHmac('sha256', secret).update(message).digest('hex');
  return safeEqual(expected, received.toLowerCase());
}

/** Signs a callback query the way Shopify does (used by the test mock). */
export function signOAuthCallback(
  query: Record<string, string>,
  secret: string,
): string {
  const message = Object.entries(query)
    .filter(([key]) => key !== 'hmac')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
  return createHmac('sha256', secret).update(message).digest('hex');
}

/**
 * Verifies `X-Shopify-Hmac-Sha256`: the base64 HMAC-SHA256 of the RAW request
 * body with the client secret. Missing or malformed headers are invalid.
 */
export function verifyWebhookHmac(
  rawBody: Buffer,
  header: string | undefined,
  secret: string,
): boolean {
  if (typeof header !== 'string' || header === '') return false;
  const expected = createHmac('sha256', secret)
    .update(rawBody)
    .digest('base64');
  return safeEqual(expected, header.trim());
}

/** Signs a webhook body the way Shopify does (used by the test mock). */
export function signWebhookBody(
  rawBody: Buffer | string,
  secret: string,
): string {
  return createHmac('sha256', secret).update(rawBody).digest('base64');
}
