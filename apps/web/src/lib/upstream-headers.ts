import { isIP } from 'node:net';

// Headers sent from the web server to the API. The API only honors
// `X-Forwarded-For` from this server (it is its trusted proxy), so the value
// set here is what decides the client IP used by the anonymous search quota.
// It is therefore REBUILT, never forwarded: whatever the browser sent in
// X-Forwarded-For, X-Real-IP or Forwarded is discarded, and nothing the client
// controls is ever appended.

/** Headers that describe the hop to the proxy, not the message itself. */
export const SKIPPED_REQUEST_HEADERS = new Set([
  'host',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'content-length',
  // The upstream answer is passed through decoded (see proxy.ts).
  'accept-encoding',
]);

/** Client-address headers: always dropped, then set again from a trusted source. */
const CLIENT_ADDRESS_HEADERS = new Set([
  'x-forwarded-for',
  'x-real-ip',
  'forwarded',
]);

/**
 * The real client IP from the `X-Forwarded-For` the web server received.
 *
 * Each trusted reverse proxy in front of this server (the TLS terminator or
 * load balancer) appends the address of the peer it talked to, so the client
 * is the entry `hops` places from the right; everything to its left was written
 * by the client and is ignored. Without a proxy (`hops` 0, local development)
 * Next.js itself fills the header with the socket address, which is the last
 * entry too. A header that is missing, malformed or shorter than the number of
 * hops yields null: the caller then sends no address at all and the API falls
 * back to the web server's own address (a shared bucket: fail closed).
 */
export function clientIpFromForwardedFor(
  header: string | null | undefined,
  hops: number,
): string | null {
  if (!header) return null;
  const entries = header.split(',').map((entry) => entry.trim());
  const position = entries.length - Math.max(hops, 1);
  if (position < 0) return null;
  const candidate = entries[position] as string;
  return isIP(candidate) ? candidate : null;
}

/** Number of trusted proxies in front of the web server (`TRUSTED_PROXY_HOPS`). */
export function trustedProxyHops(
  value: string | undefined = process.env.TRUSTED_PROXY_HOPS,
): number {
  const hops = Number(value?.trim() || 0);
  return Number.isInteger(hops) && hops >= 0 && hops <= 10 ? hops : 0;
}

/** Request headers for the API call. */
export function buildUpstreamHeaders(
  incoming: Headers,
  hops: number = trustedProxyHops(),
): Headers {
  const headers = new Headers();
  incoming.forEach((value, key) => {
    const name = key.toLowerCase();
    if (SKIPPED_REQUEST_HEADERS.has(name)) return;
    if (CLIENT_ADDRESS_HEADERS.has(name)) return;
    headers.set(key, value);
  });
  const client = clientIpFromForwardedFor(
    incoming.get('x-forwarded-for'),
    hops,
  );
  if (client) headers.set('x-forwarded-for', client);
  return headers;
}
