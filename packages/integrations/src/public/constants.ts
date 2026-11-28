/**
 * Bounds of one public indexing run (HU-033). They are hard limits: when one
 * is reached the run stops reading, records it, and ends PARTIAL, so nothing
 * is declared missing from a site that was not read completely.
 */

/** Pages requested in one run. */
export const MAX_PAGES_PER_RUN = 5000;
/** URLs kept from the sitemaps of one run (memory bound, not a request bound). */
export const MAX_DISCOVERED_URLS = 50_000;
/** Sitemap files read in one run (index and children together). */
export const MAX_SITEMAP_FILES = 50;
/** An index may point to indexes, one level deep. */
export const MAX_SITEMAP_DEPTH = 2;
/** A sitemap, compressed and decompressed. */
export const MAX_SITEMAP_BYTES = 10 * 1024 * 1024;
/** A product page. */
export const MAX_PAGE_BYTES = 2 * 1024 * 1024;
/** robots.txt (RFC 9309 asks for at least 500 KiB). */
export const MAX_ROBOTS_BYTES = 512 * 1024;
/** Products read from one page (a ProductGroup with many variants). */
export const MAX_PRODUCTS_PER_PAGE = 100;
/** Deadline of one request, redirects included. */
export const PUBLIC_REQUEST_TIMEOUT_MS = 20_000;
/** Originals handed to the ingestion at a time. */
export const RECORDS_PER_BATCH = 50;
/**
 * Consecutive requests that failed on the network or with a 5xx: the run is
 * aborted as a transient failure instead of hammering a site that is down.
 */
export const MAX_CONSECUTIVE_FAILURES = 5;
