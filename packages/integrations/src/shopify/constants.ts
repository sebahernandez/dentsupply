/**
 * Latest stable Admin API version at the time of writing (2026-10, supported
 * until 2027-10-16). Pinned on purpose: it is part of every stored original's
 * provenance and is reviewed on every quarterly release (decision HU-031).
 */
export const SHOPIFY_API_VERSION = '2026-10';

/**
 * Access scopes requested at install: read-only, products and inventory. A
 * write scope is never requested.
 *
 * `read_products` alone is enough to READ quantities (`ProductVariant.
 * inventoryQuantity`, `InventoryItem.tracked`; InventoryItem accepts
 * `read_inventory` OR `read_products`). `read_inventory` is kept because the
 * `inventory_levels/update` webhook topic requires it ("Requires the
 * read_inventory scope", WebhookSubscriptionTopic 2026-10) and a stock change
 * does not fire `products/update`: without it stock would only refresh in the
 * daily reconciliation.
 */
export const SHOPIFY_SCOPES: readonly string[] = [
  'read_products',
  'read_inventory',
];

/** Purposes bound into the AAD of each encrypted secret. */
export const SHOPIFY_TOKEN_PURPOSE = 'shopify-token';
export const SHOPIFY_APP_SECRET_PURPOSE = 'shopify-app-secret';

/** Lifetime of the OAuth `state` (single use). */
export const OAUTH_STATE_TTL_MS = 10 * 60_000;

/** The access token is refreshed when it expires within this window. */
export const TOKEN_REFRESH_MARGIN_MS = 5 * 60_000;

/** How long processed webhook delivery ids are remembered (Shopify retries for 48 h). */
export const WEBHOOK_DELIVERY_TTL_MS = 7 * 24 * 3_600_000;

/** Webhook topics subscribed through the API after an install (HU-031). */
export const SHOPIFY_WEBHOOK_SUBSCRIPTIONS = [
  'PRODUCTS_CREATE',
  'PRODUCTS_UPDATE',
  'PRODUCTS_DELETE',
  'INVENTORY_LEVELS_UPDATE',
  'APP_UNINSTALLED',
] as const;
export type ShopifyWebhookSubscriptionTopic =
  (typeof SHOPIFY_WEBHOOK_SUBSCRIPTIONS)[number];

/** Page sizes, chosen so a page stays well under the 1000-point query limit. */
export const PRODUCTS_PAGE_SIZE = 10;
export const VARIANTS_PAGE_SIZE = 25;
