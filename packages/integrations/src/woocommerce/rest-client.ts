import type { EgressClient, EgressResponse } from '@dentsupply/egress';
import { SyncError, classifyHttpStatus } from '@dentsupply/catalog';
import {
  MAX_PAGES,
  PRODUCTS_PER_PAGE,
  REQUEST_TIMEOUT_MS,
  WOOCOMMERCE_REST_PATH,
} from './constants.js';

export const WOOCOMMERCE_BAD_RESPONSE = 'WOOCOMMERCE_BAD_RESPONSE';
export const WOOCOMMERCE_CURRENCY_UNAVAILABLE =
  'WOOCOMMERCE_CURRENCY_UNAVAILABLE';

export interface WooRestKeys {
  consumerKey: string;
  consumerSecret: string;
}

/** `Authorization: Basic base64(key:secret)`: never a query-string key. */
export function basicAuthHeader(keys: WooRestKeys): string {
  return `Basic ${Buffer.from(`${keys.consumerKey}:${keys.consumerSecret}`).toString('base64')}`;
}

/** Endpoint stored in the provenance of an original (no credentials). */
export const restEndpoint = (origin: string, path: string): string =>
  `${origin}${WOOCOMMERCE_REST_PATH}${path}`;

export interface RestPage {
  items: unknown[];
  totalPages: number | null;
}

/**
 * WooCommerce REST API client for ONE store (HU-032). It always calls the
 * origin it was built with, over https, through the SSRF-safe egress client,
 * with HTTP Basic authentication in the Authorization header. HTTP failures
 * are classified like every connector (HU-036): 401/403 is a permanent
 * AUTH_REJECTED, 429/5xx transient (Retry-After honoured by the queue).
 */
export class WooRestClient {
  constructor(
    private readonly egress: EgressClient,
    private readonly origin: string,
    private readonly keys: WooRestKeys,
    private readonly timeoutMs: number = REQUEST_TIMEOUT_MS,
  ) {}

  /** One GET; throws a classified SyncError for any non-2xx answer. */
  async get(
    path: string,
    query: Record<string, string | number | boolean> = {},
  ): Promise<EgressResponse> {
    const qs = new URLSearchParams(
      Object.entries(query).map(([k, v]) => [k, String(v)]),
    ).toString();
    const response = await this.egress.request({
      url: `${restEndpoint(this.origin, path)}${qs ? `?${qs}` : ''}`,
      method: 'GET',
      headers: {
        accept: 'application/json',
        authorization: basicAuthHeader(this.keys),
      },
      timeoutMs: this.timeoutMs,
    });
    const failure = classifyHttpStatus(response.status, response.retryAfterMs);
    if (failure) throw failure;
    return response;
  }

  json<T>(response: EgressResponse): T {
    try {
      return JSON.parse(response.text()) as T;
    } catch {
      throw new SyncError(WOOCOMMERCE_BAD_RESPONSE, 'TRANSIENT', {
        httpStatus: response.status,
      });
    }
  }

  /** One page of a collection, with the total the store reports. */
  async page(
    path: string,
    query: Record<string, string | number | boolean>,
    page: number,
  ): Promise<RestPage> {
    const response = await this.get(path, {
      ...query,
      per_page: PRODUCTS_PER_PAGE,
      page,
    });
    const items = this.json<unknown>(response);
    if (!Array.isArray(items)) {
      throw new SyncError(WOOCOMMERCE_BAD_RESPONSE, 'TRANSIENT', {
        httpStatus: response.status,
      });
    }
    const total = Number(response.headers['x-wp-totalpages']);
    return {
      items,
      totalPages: Number.isInteger(total) && total >= 0 ? total : null,
    };
  }

  /**
   * Every page of a collection, lazily. Stops at `X-WP-TotalPages` (or at a
   * short page when the store does not send it). A failure while paging
   * throws: the run is retried and is never declared complete.
   */
  async *pages(
    path: string,
    query: Record<string, string | number | boolean> = {},
  ): AsyncGenerator<unknown[]> {
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const { items, totalPages } = await this.page(path, query, page);
      if (items.length > 0) yield items;
      const last =
        totalPages !== null
          ? page >= totalPages
          : items.length < PRODUCTS_PER_PAGE;
      if (last || items.length === 0) return;
    }
    // A store with more than MAX_PAGES pages is not a store we can read whole.
    throw new SyncError('WOOCOMMERCE_TOO_MANY_PAGES', 'PERMANENT', {
      reason: 'OTHER',
    });
  }

  /**
   * The store currency (ISO 4217), read once per run from the general
   * settings and, if that is not available, from the system status.
   */
  async currency(): Promise<string> {
    const fromSettings = await this.tryCurrency(
      '/settings/general/woocommerce_currency',
      (body) => (body as { value?: unknown } | null)?.value,
    );
    if (fromSettings) return fromSettings;
    const fromStatus = await this.tryCurrency(
      '/system_status',
      (body) =>
        (body as { settings?: { currency?: unknown } } | null)?.settings
          ?.currency,
    );
    if (fromStatus) return fromStatus;
    throw new SyncError(WOOCOMMERCE_CURRENCY_UNAVAILABLE, 'TRANSIENT');
  }

  private async tryCurrency(
    path: string,
    pick: (body: unknown) => unknown,
  ): Promise<string | null> {
    try {
      const body = this.json<unknown>(await this.get(path));
      const value = pick(body);
      return typeof value === 'string' && /^[A-Za-z]{3}$/.test(value.trim())
        ? value.trim().toUpperCase()
        : null;
    } catch (error) {
      // Only "this route does not answer" (a permanent 4xx that says nothing
      // about the credentials) means "try the other source". Everything else
      // -- rejected credentials, transient failures, a blocked address -- is
      // the run's problem and is raised as it is.
      if (
        error instanceof SyncError &&
        error.kind === 'PERMANENT' &&
        error.reason !== 'AUTH_REJECTED'
      ) {
        return null;
      }
      throw error;
    }
  }
}
