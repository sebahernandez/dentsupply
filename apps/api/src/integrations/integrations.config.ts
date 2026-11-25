import { CredentialCipher } from '@dentsupply/integrations';
import type { IdentityConfig } from '../identity/identity.config.js';

export const INTEGRATIONS_CONFIG = Symbol('INTEGRATIONS_CONFIG');
export const SHOPIFY_EGRESS = Symbol('SHOPIFY_EGRESS');

export interface IntegrationsConfig {
  /** AES-256-GCM key ring of the stored credentials (HU-031). */
  cipher: CredentialCipher;
  /**
   * Public origin (and path prefix) on which Shopify reaches the API: the
   * OAuth callback and the webhooks are derived from it. Behind the web
   * proxy it is `<web origin>/api`.
   */
  apiPublicUrl: string;
  /** Where the browser lands after the OAuth callback. */
  webOrigin: string;
}

/**
 * `CREDENTIALS_ENCRYPTION_KEY` is required in every environment (no default,
 * not even in tests: the test setup sets an obvious test-only value).
 * `API_PUBLIC_URL` defaults to BETTER_AUTH_URL, which is right locally.
 */
export function loadIntegrationsConfig(
  env: NodeJS.ProcessEnv,
  identity: Pick<IdentityConfig, 'authUrl' | 'webOrigin'>,
): IntegrationsConfig {
  const apiPublicUrl = (env.API_PUBLIC_URL?.trim() || identity.authUrl).replace(
    /\/+$/,
    '',
  );
  let url: URL;
  try {
    url = new URL(apiPublicUrl);
  } catch {
    throw new Error('API_PUBLIC_URL is not a valid URL');
  }
  // Shopify only calls https endpoints (callback and webhooks).
  if (env.NODE_ENV === 'production' && url.protocol !== 'https:') {
    throw new Error('API_PUBLIC_URL must be https in production');
  }
  return {
    cipher: CredentialCipher.fromEnv(env),
    apiPublicUrl,
    webOrigin: identity.webOrigin,
  };
}
