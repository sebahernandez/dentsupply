/** Longest URL a public source may list or discover. */
export const MAX_PUBLIC_URL_LENGTH = 2000;

/**
 * The only URLs the public indexer may request for a source (HU-033): https,
 * no credentials, the default port, and EXACTLY the host of the source
 * (`normalizeSourceDomain`). A subdomain (`www.` included) is another host and
 * is refused: a site that lives on `www.` is registered with that host. The
 * fragment is dropped; path and query are kept as written. Returns the
 * normalized URL, or null when it may not be requested.
 */
export function normalizeSiteUrl(
  raw: string,
  domain: string,
  base?: string,
): string | null {
  const text = raw.trim();
  if (text === '' || text.length > MAX_PUBLIC_URL_LENGTH) return null;
  let url: URL;
  try {
    url = base === undefined ? new URL(text) : new URL(text, base);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  if (url.port !== '') return null;
  if (url.hostname.replace(/\.$/, '') !== domain) return null;
  url.hash = '';
  return url.href.length > MAX_PUBLIC_URL_LENGTH ? null : url.href;
}
