import { normalizeSourceDomain } from '@dentsupply/catalog';

export interface StoreUrl {
  /** `https://tienda.cl`: the only thing the platform ever calls. */
  origin: string;
  /** Normalized host (lowercase, punycode). */
  domain: string;
}

/**
 * Normalizes what a person types as the store: an https URL of the site root
 * (`https://Tienda.cl`, `https://tienda.cl/`). Returns the origin, or null for
 * anything that could make a request go elsewhere or is not a site root:
 * other schemes, userinfo, a port, a path, a query, a fragment, an IP literal
 * or a single-label host. The network policy (private ranges, DNS, redirects)
 * is applied separately by the egress client.
 */
export function parseStoreUrl(input: unknown): StoreUrl | null {
  if (typeof input !== 'string') return null;
  const text = input.trim();
  if (text === '' || text.length > 255) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.port !== '' && url.port !== '443') return null;
  if (url.pathname !== '/' && url.pathname !== '') return null;
  if (url.search !== '' || url.hash !== '') return null;
  try {
    const domain = normalizeSourceDomain(text);
    return { origin: `https://${domain}`, domain };
  } catch {
    return null;
  }
}
