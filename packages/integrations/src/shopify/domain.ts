/** `^[a-z0-9][a-z0-9-]*\.myshopify\.com$`, anchored at both ends. */
export const SHOP_DOMAIN_PATTERN = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;

/**
 * Normalizes what a person types as the store: `Tienda.myshopify.com`,
 * `https://tienda.myshopify.com/`. Returns the lowercase host when it is a
 * `*.myshopify.com` shop, otherwise null. Anything that would let the request
 * go elsewhere (a port, a path, userinfo, a suffix such as
 * `.myshopify.com.attacker.net`) is rejected.
 */
export function parseShopDomain(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  let text = input.trim().toLowerCase();
  if (text === '' || text.length > 255) return null;
  text = text.replace(/^https:\/\//, '').replace(/\/+$/, '');
  return SHOP_DOMAIN_PATTERN.test(text) ? text : null;
}
