export const IDENTITY_CONFIG = Symbol('IDENTITY_CONFIG');

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
  /** OIDC discovery document; defaults to Google's. Overridden in tests. */
  discoveryUrl: string;
}

export interface IdentityConfig {
  nodeEnv: string;
  /** Public base URL of the API (OAuth redirect URIs are derived from it). */
  authUrl: string;
  authSecret: string;
  /** Browser origin of the web app: trusted origin, CORS and email links. */
  webOrigin: string;
  /**
   * Whether session cookies carry the Secure attribute. Always true except
   * for NODE_ENV=development|test served over http://localhost.
   */
  secureCookies: boolean;
  smtp: {
    host: string;
    port: number;
    from: string;
    secure: boolean;
    user?: string;
    pass?: string;
  };
  /** Absent when Google sign-in is not configured. */
  google?: GoogleConfig;
}

export const GOOGLE_DISCOVERY_URL =
  'https://accounts.google.com/.well-known/openid-configuration';

const MIN_SECRET_LENGTH = 32;
const RELAXED_COOKIE_ENVS = new Set(['development', 'test']);
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Secure cookies may be relaxed only in development/test over plain-http
 * localhost; every other environment (including production behind https)
 * must send Secure cookies.
 */
export function resolveSecureCookies(
  nodeEnv: string | undefined,
  authUrl: string,
): boolean {
  const url = new URL(authUrl);
  const relaxed =
    RELAXED_COOKIE_ENVS.has(nodeEnv ?? '') &&
    url.protocol === 'http:' &&
    LOCAL_HOSTS.has(url.hostname);
  return !relaxed;
}

/**
 * Reads a required variable. Outside production a local default may be given;
 * secrets never have one.
 */
function required(
  env: NodeJS.ProcessEnv,
  name: string,
  devDefault?: string,
): string {
  const value = env[name]?.trim();
  if (value) return value;
  if (devDefault !== undefined && env.NODE_ENV !== 'production') {
    return devDefault;
  }
  throw new Error(`${name} is not set`);
}

function parseOrigin(name: string, value: string): string {
  const url = new URL(value);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`${name} must be an http(s) origin`);
  }
  return url.origin;
}

export function loadIdentityConfig(
  env: NodeJS.ProcessEnv = process.env,
): IdentityConfig {
  const nodeEnv = env.NODE_ENV ?? 'development';
  const authSecret = required(env, 'BETTER_AUTH_SECRET');
  if (authSecret.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `BETTER_AUTH_SECRET must be at least ${MIN_SECRET_LENGTH} characters`,
    );
  }
  const authUrl = parseOrigin(
    'BETTER_AUTH_URL',
    required(env, 'BETTER_AUTH_URL', `http://localhost:${env.PORT ?? 3001}`),
  );
  const webOrigin = parseOrigin(
    'WEB_ORIGIN',
    required(env, 'WEB_ORIGIN', 'http://localhost:3000'),
  );

  const googleId = env.GOOGLE_CLIENT_ID?.trim();
  const googleSecret = env.GOOGLE_CLIENT_SECRET?.trim();

  return {
    nodeEnv,
    authUrl,
    authSecret,
    webOrigin,
    secureCookies: resolveSecureCookies(nodeEnv, authUrl),
    smtp: {
      host: required(env, 'SMTP_HOST', '127.0.0.1'),
      port: Number(required(env, 'SMTP_PORT', '1025')),
      from: required(
        env,
        'MAIL_FROM',
        'DentSupply <no-reply@dentsupply.local>',
      ),
      secure: env.SMTP_SECURE === 'true',
      user: env.SMTP_USER || undefined,
      pass: env.SMTP_PASS || undefined,
    },
    google:
      googleId && googleSecret
        ? {
            clientId: googleId,
            clientSecret: googleSecret,
            discoveryUrl:
              env.GOOGLE_DISCOVERY_URL?.trim() || GOOGLE_DISCOVERY_URL,
          }
        : undefined,
  };
}
