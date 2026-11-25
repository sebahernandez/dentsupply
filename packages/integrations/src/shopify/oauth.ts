import type { EgressClient } from '@dentsupply/egress';
import { SyncError, classifyHttpStatus } from '@dentsupply/catalog';

export interface ShopifyAppCredentials {
  clientId: string;
  clientSecret: string;
}

/** What Shopify returns for an authorization code or a refresh token. */
export interface ShopifyTokenResponse {
  accessToken: string;
  refreshToken: string | null;
  /** Seconds until the access token expires; null for a non-expiring one. */
  expiresIn: number | null;
  refreshTokenExpiresIn: number | null;
  /** Granted scopes, as a set. */
  scopes: string[];
}

/** The OAuth failures a person can be told about (never the details). */
export class ShopifyOAuthError extends Error {
  constructor(
    readonly code: 'EXCHANGE_FAILED' | 'EXCHANGE_UNREACHABLE',
    readonly httpStatus: number | null = null,
  ) {
    super(code);
    this.name = 'ShopifyOAuthError';
  }
}

/**
 * The URL the merchant is sent to (authorization code grant, offline access:
 * no `grant_options[]=per-user`). The scopes are exactly what the app needs.
 */
export function buildAuthorizeUrl(input: {
  shop: string;
  clientId: string;
  scopes: readonly string[];
  redirectUri: string;
  state: string;
}): string {
  const params = new URLSearchParams({
    client_id: input.clientId,
    scope: input.scopes.join(','),
    redirect_uri: input.redirectUri,
    state: input.state,
  });
  return `https://${input.shop}/admin/oauth/authorize?${params.toString()}`;
}

/** `read_products,read_inventory` -> a sorted, de-duplicated list. */
export function parseScopes(text: unknown): string[] {
  if (typeof text !== 'string') return [];
  return [
    ...new Set(
      text
        .split(',')
        .map((scope) => scope.trim())
        .filter(Boolean),
    ),
  ].sort();
}

/** True when the granted scopes are exactly the requested ones. */
export function scopesMatch(
  granted: readonly string[],
  requested: readonly string[],
): boolean {
  const a = [...new Set(granted)].sort();
  const b = [...new Set(requested)].sort();
  return a.length === b.length && a.every((scope, i) => scope === b[i]);
}

function parseTokenResponse(body: string): ShopifyTokenResponse | null {
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(body) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (typeof data.access_token !== 'string' || data.access_token === '') {
    return null;
  }
  const seconds = (value: unknown): number | null =>
    typeof value === 'number' && Number.isFinite(value) && value > 0
      ? value
      : null;
  return {
    accessToken: data.access_token,
    refreshToken:
      typeof data.refresh_token === 'string' && data.refresh_token !== ''
        ? data.refresh_token
        : null,
    expiresIn: seconds(data.expires_in),
    refreshTokenExpiresIn: seconds(data.refresh_token_expires_in),
    scopes: parseScopes(data.scope),
  };
}

async function postToken(
  egress: EgressClient,
  shop: string,
  form: Record<string, string>,
): Promise<{ status: number; body: string; retryAfterMs: number | null }> {
  const response = await egress.request({
    url: `https://${shop}/admin/oauth/access_token`,
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      accept: 'application/json',
    },
    body: new URLSearchParams(form).toString(),
    timeoutMs: 30_000,
  });
  return {
    status: response.status,
    body: response.text(),
    retryAfterMs: response.retryAfterMs,
  };
}

/**
 * Exchanges the authorization code for an OFFLINE access token. It asks for an
 * expiring token (`expiring=1`): custom apps created from 2026-12-01 must use
 * them, and older ones accept them. Any failure is an ShopifyOAuthError: the
 * caller stores nothing.
 */
export async function exchangeAuthorizationCode(
  egress: EgressClient,
  shop: string,
  app: ShopifyAppCredentials,
  code: string,
): Promise<ShopifyTokenResponse> {
  let result;
  try {
    result = await postToken(egress, shop, {
      client_id: app.clientId,
      client_secret: app.clientSecret,
      code,
      expiring: '1',
    });
  } catch {
    throw new ShopifyOAuthError('EXCHANGE_UNREACHABLE');
  }
  const parsed =
    result.status >= 200 && result.status < 300
      ? parseTokenResponse(result.body)
      : null;
  if (!parsed) throw new ShopifyOAuthError('EXCHANGE_FAILED', result.status);
  return parsed;
}

/**
 * Renews an expiring offline token. The refresh token is single-use but a
 * repeated request with the same one returns the same rotated pair, so a retry
 * after a network failure is safe. A 400/401/403 means the refresh token is
 * no longer valid (expired after 90 days or the app was uninstalled): a
 * permanent AUTH_REJECTED. Network and 5xx failures are transient.
 */
export async function refreshAccessToken(
  egress: EgressClient,
  shop: string,
  app: ShopifyAppCredentials,
  refreshToken: string,
): Promise<ShopifyTokenResponse> {
  const result = await postToken(egress, shop, {
    client_id: app.clientId,
    client_secret: app.clientSecret,
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  });
  if ([400, 401, 403].includes(result.status)) {
    throw new SyncError(`HTTP_${result.status}`, 'PERMANENT', {
      reason: 'AUTH_REJECTED',
      httpStatus: result.status,
    });
  }
  const failure = classifyHttpStatus(result.status, result.retryAfterMs);
  if (failure) throw failure;
  const parsed = parseTokenResponse(result.body);
  if (!parsed) throw new SyncError('SHOPIFY_BAD_RESPONSE', 'TRANSIENT');
  return parsed;
}
