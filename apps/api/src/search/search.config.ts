import { TrustedProxies } from './domain/client-ip.js';

export const SEARCH_CONFIG = Symbol('SEARCH_CONFIG');

/** HU-001: exactly two valid anonymous searches, once, never renewed. */
export const ANONYMOUS_QUOTA = 2;
/** HU-001: valid anonymous searches per network (IP hash) in a rolling day. */
export const NETWORK_CAP = 10;
export const NETWORK_WINDOW_MS = 24 * 60 * 60 * 1000;
/** HU-002: how long an unexecuted query waits for a verified sign-in. */
export const PENDING_TTL_MS = 24 * 60 * 60 * 1000;

export interface SearchConfig {
  /** HMAC key of the visitor cookie and of query fingerprints. */
  visitorCookieSecret: string;
  /** HMAC key of stored IP hashes. */
  ipHashSecret: string;
  /** Peers whose X-Forwarded-For is honored (IPs or CIDR ranges). */
  trustedProxies: TrustedProxies;
  /** Same rule as the session cookie: Secure except dev/test over localhost. */
  secureCookies: boolean;
}

const MIN_SECRET_LENGTH = 32;
const LOOPBACK = ['127.0.0.1', '::1'];

function secret(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is not set`);
  if (value.length < MIN_SECRET_LENGTH) {
    throw new Error(`${name} must be at least ${MIN_SECRET_LENGTH} characters`);
  }
  return value;
}

/**
 * The two secrets are required in every environment (no defaults, not even in
 * tests: the test setup sets obvious test-only values). Trusted proxies
 * default to loopback only in development/test; elsewhere nothing is trusted
 * until TRUSTED_PROXY_IPS lists the web server.
 */
export function loadSearchConfig(
  env: NodeJS.ProcessEnv,
  secureCookies: boolean,
): SearchConfig {
  const nodeEnv = env.NODE_ENV ?? 'development';
  const listed = env.TRUSTED_PROXY_IPS?.split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  const trusted =
    listed ?? (nodeEnv === 'development' || nodeEnv === 'test' ? LOOPBACK : []);
  return {
    visitorCookieSecret: secret(env, 'VISITOR_COOKIE_SECRET'),
    ipHashSecret: secret(env, 'IP_HASH_SECRET'),
    trustedProxies: new TrustedProxies(trusted),
    secureCookies,
  };
}
