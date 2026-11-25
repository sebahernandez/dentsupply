import type { EgressClient } from '@dentsupply/egress';
import { SyncError, classifyHttpStatus } from '@dentsupply/catalog';
import { SHOPIFY_API_VERSION } from './constants.js';

export const SHOPIFY_THROTTLED = 'SHOPIFY_THROTTLED';
export const SHOPIFY_GRAPHQL_ERROR = 'SHOPIFY_GRAPHQL_ERROR';
export const SHOPIFY_BAD_RESPONSE = 'SHOPIFY_BAD_RESPONSE';

/** Endpoint stored in the provenance of an original (no credentials). */
export function graphqlEndpoint(shop: string): string {
  return `https://${shop}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`;
}

interface GraphqlEnvelope {
  data?: unknown;
  errors?: { message?: string; extensions?: { code?: string } }[];
  extensions?: {
    cost?: {
      requestedQueryCost?: number;
      throttleStatus?: {
        maximumAvailable?: number;
        currentlyAvailable?: number;
        restoreRate?: number;
      };
    };
  };
}

export interface GraphqlClientOptions {
  /** How many times a THROTTLED page is retried in place. */
  maxThrottleRetries?: number;
  /** The longest wait honoured in place; a longer one is left to the queue. */
  maxInlineWaitMs?: number;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Milliseconds until the bucket holds enough points for `requested`
 * (leaky bucket: `(requested - currentlyAvailable) / restoreRate`).
 */
export function throttleWaitMs(envelope: GraphqlEnvelope): number {
  const cost = envelope.extensions?.cost;
  const status = cost?.throttleStatus;
  const rate = status?.restoreRate ?? 50;
  const missing =
    (cost?.requestedQueryCost ?? 0) - (status?.currentlyAvailable ?? 0);
  return Math.max(1000, Math.ceil((Math.max(0, missing) / rate) * 1000) + 250);
}

/**
 * GraphQL Admin API client for one shop (HU-031). Every call goes through the
 * SSRF-safe egress client. HTTP failures are classified like every connector
 * (HU-036): 401/403 is a permanent AUTH_REJECTED, 429/5xx transient. A
 * THROTTLED answer (HTTP 200 with an error) is waited out in place when the
 * bucket refills quickly, and otherwise raised as a transient failure with the
 * wait as Retry-After, so the queue backs off.
 */
export class ShopifyGraphqlClient {
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxThrottleRetries: number;
  private readonly maxInlineWaitMs: number;
  private readonly timeoutMs: number;

  constructor(
    private readonly egress: EgressClient,
    private readonly shop: string,
    private readonly accessToken: string,
    options: GraphqlClientOptions = {},
  ) {
    this.sleep = options.sleep ?? defaultSleep;
    this.maxThrottleRetries = options.maxThrottleRetries ?? 2;
    this.maxInlineWaitMs = options.maxInlineWaitMs ?? 10_000;
    this.timeoutMs = options.timeoutMs ?? 30_000;
  }

  async query<T>(
    document: string,
    variables: Record<string, unknown> = {},
  ): Promise<T> {
    for (let attempt = 0; ; attempt += 1) {
      const response = await this.egress.request({
        url: graphqlEndpoint(this.shop),
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          'x-shopify-access-token': this.accessToken,
        },
        body: JSON.stringify({ query: document, variables }),
        timeoutMs: this.timeoutMs,
      });
      const failure = classifyHttpStatus(
        response.status,
        response.retryAfterMs,
      );
      if (failure) throw failure;

      let envelope: GraphqlEnvelope;
      try {
        envelope = JSON.parse(response.text()) as GraphqlEnvelope;
      } catch {
        throw new SyncError(SHOPIFY_BAD_RESPONSE, 'TRANSIENT', {
          httpStatus: response.status,
        });
      }

      const errors = envelope.errors ?? [];
      if (errors.some((e) => e.extensions?.code === 'THROTTLED')) {
        const waitMs = throttleWaitMs(envelope);
        if (
          attempt < this.maxThrottleRetries &&
          waitMs <= this.maxInlineWaitMs
        ) {
          await this.sleep(waitMs);
          continue;
        }
        throw new SyncError(SHOPIFY_THROTTLED, 'TRANSIENT', {
          retryAfterMs: waitMs,
          httpStatus: response.status,
        });
      }
      if (errors.some((e) => e.extensions?.code === 'ACCESS_DENIED')) {
        throw new SyncError('HTTP_403', 'PERMANENT', {
          reason: 'AUTH_REJECTED',
          httpStatus: 403,
        });
      }
      if (errors.length > 0 || envelope.data === undefined) {
        // Only the code is kept: never the message (it may echo content).
        throw new SyncError(SHOPIFY_GRAPHQL_ERROR, 'PERMANENT', {
          reason: 'OTHER',
          httpStatus: response.status,
        });
      }
      return envelope.data as T;
    }
  }
}
