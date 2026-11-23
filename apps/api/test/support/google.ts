import { WEB_ORIGIN, cookieHeader, type TestApp } from './app.js';
import type { IdTokenClaims, MockOidcProvider } from './mock-oidc.js';

export const CALLBACK_URL = `${WEB_ORIGIN}/dashboard`;
export const ERROR_URL = `${WEB_ORIGIN}/login`;
export const NEW_USER_URL = `${WEB_ORIGIN}/complete-profile`;

export interface GoogleResult {
  status: number;
  location: string;
  /** Cookie request header built from the callback's Set-Cookie headers. */
  sessionCookie: string;
  /** Raw Set-Cookie headers of the callback response. */
  setCookies: string[];
  /** id_token handed out by the mock token endpoint. */
  idToken: string;
}

function parseAuthorizationUrl(url: string) {
  const parsed = new URL(url);
  return {
    state: parsed.searchParams.get('state') ?? '',
    nonce: parsed.searchParams.get('nonce') ?? undefined,
  };
}

export interface GoogleFlowOptions {
  claims: Omit<IdTokenClaims, 'nonce'> & { nonce?: string | null };
  /** Existing session cookie: switches to the explicit-link flow. */
  linkWithCookie?: string;
  signWithOtherKey?: boolean;
  /** Override state sent back to the callback. */
  state?: string;
  /** Drop the state cookie to simulate a mismatched browser. */
  dropStateCookie?: boolean;
  /** Query overrides, for example `{ error: 'access_denied' }` (no code). */
  callbackQuery?: Record<string, string>;
}

/**
 * Drives the whole Google flow the way a browser would: start (sign-in or
 * link), "authenticate at Google" through the mock, then hit the callback.
 */
export async function runGoogleFlow(
  t: TestApp,
  mock: MockOidcProvider,
  options: GoogleFlowOptions,
): Promise<GoogleResult> {
  let authorizationUrl: string;
  let stateCookies: string[];
  if (options.linkWithCookie) {
    const res = await t
      .http()
      .post('/me/google/link')
      .set('Origin', WEB_ORIGIN)
      .set('Cookie', options.linkWithCookie)
      .expect(200);
    authorizationUrl = res.body.url;
    stateCookies = res.headers['set-cookie'] as unknown as string[];
  } else {
    const res = await t
      .http()
      .post('/auth/oauth/sign-in/social')
      .set('Origin', WEB_ORIGIN)
      .send({
        provider: 'google',
        callbackURL: CALLBACK_URL,
        errorCallbackURL: ERROR_URL,
        newUserCallbackURL: NEW_USER_URL,
      })
      .expect(200);
    authorizationUrl = res.body.url;
    stateCookies = res.headers['set-cookie'] as unknown as string[];
  }

  const { state, nonce } = parseAuthorizationUrl(authorizationUrl);
  const { nonce: claimNonce, ...claims } = options.claims;
  const idToken = await mock.signIdToken(
    {
      ...claims,
      nonce: claimNonce === null ? undefined : (claimNonce ?? nonce),
    },
    { signWithOtherKey: options.signWithOtherKey },
  );
  mock.nextIdToken = idToken;

  const cookies = [
    options.dropStateCookie ? '' : cookieHeader(stateCookies),
    options.linkWithCookie ?? '',
  ]
    .filter(Boolean)
    .join('; ');
  const query = new URLSearchParams(
    options.callbackQuery ?? { code: 'mock-authorization-code' },
  );
  query.set('state', options.state ?? state);

  const callback = t
    .http()
    .get(`/auth/oauth/callback/google?${query.toString()}`);
  if (cookies) callback.set('Cookie', cookies);
  const res = await callback;
  const setCookies = (res.headers['set-cookie'] ?? []) as unknown as string[];
  return {
    status: res.status,
    location: res.headers['location'] ?? '',
    sessionCookie: cookieHeader(setCookies),
    setCookies,
    idToken,
  };
}
