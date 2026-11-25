/** REST namespace of every call to a store; part of each original's provenance. */
export const WOOCOMMERCE_API_VERSION = 'wc/v3';
export const WOOCOMMERCE_REST_PATH = '/wp-json/wc/v3';

/** Shown to the merchant on the WooCommerce authorization screen. */
export const WOOCOMMERCE_APP_NAME = 'DentSupply';
/** Read-only keys: a write scope is never requested (HU-032). */
export const WOOCOMMERCE_SCOPE = 'read';

/** Purpose bound into the AAD of the encrypted API keys. */
export const WOOCOMMERCE_KEYS_PURPOSE = 'woocommerce-keys';

/** Lifetime of the single-use connection token (the `user_id` of the flow). */
export const CONNECTION_TOKEN_TTL_MS = 15 * 60_000;

/** WooCommerce allows at most 100 items per page. */
export const PRODUCTS_PER_PAGE = 100;
/** Safety bound on the pages of one collection (100 items each). */
export const MAX_PAGES = 5_000;

/**
 * An incremental read starts this long before the start of the last
 * successful run, so a product saved while that run was reading, or a small
 * clock difference with the store, can never fall between two runs. Reading a
 * product twice is harmless: the ingestion is idempotent.
 */
export const WATERMARK_OVERLAP_MS = 2 * 60_000;

/** Timeout of one request to a store. */
export const REQUEST_TIMEOUT_MS = 30_000;
/** Timeout of the checks done while the merchant or WooCommerce is waiting. */
export const CHECK_TIMEOUT_MS = 10_000;
