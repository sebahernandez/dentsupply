/**
 * Routes that are deliberately NOT part of the isolation harness, each with
 * the reason it cannot expose another user's or another tenant's data.
 *
 * Adding a controller route without registering it in `endpoints.ts` or
 * listing it here fails `route-coverage.e2e-spec.ts`. Prefer registering the
 * route in the harness; list it here only when it is truly public or acts on
 * nothing but a single-use credential carried in the request itself.
 */
export const PUBLIC_ROUTES: Record<string, string> = {
  'GET /health': 'public: liveness probe, no data',
  'GET /health/ready': 'public: readiness probe, no tenant data',
  'GET /specialties': 'public: static specialty catalog',
  'GET /auth/providers': 'public: reports whether Google sign-in is configured',
  'POST /auth/register':
    'public: creates an account; identical response always',
  'POST /auth/verify-email':
    'credential-bound: the single-use token is the key',
  'POST /auth/resend-verification': 'public: identical response always',
  'POST /auth/login': 'public: authenticates the caller only',
  'POST /auth/logout': "self-only: ends the caller's own session",
  'POST /auth/forgot-password': 'public: identical response always',
  'POST /auth/reset-password':
    'credential-bound: the single-use token is the key',
  'POST /email-change/confirm':
    'credential-bound: the single-use token is the key',
  'POST /invitations/lookup':
    'credential-bound: reveals only validity, clinic name and role of the link holder',
  'POST /supplier-invitations/lookup':
    'credential-bound: reveals only validity, supplier name and role of the link holder',
  'POST /search':
    'public: reads the shared catalog; anonymous callers are limited by quota, signed-in callers only write their own history',
  'POST /webhooks/shopify':
    'credential-bound: nothing is processed unless the HMAC-SHA256 of the raw body verifies with the client secret of the supplier that owns the shop (401 otherwise); it can only enqueue a refresh read from the API or end that shop connection',
  'POST /integrations/woocommerce/callback':
    'credential-bound: nothing is stored unless the body carries a live single-use connection token (unknown, expired and used ones are discarded), read-only keys, and keys that work against the store registered when that token was issued (never a URL from the payload); it always answers 200 and leaks nothing about which tokens exist',
  'GET /search/quota':
    'public: reports the remaining anonymous quota of the caller own browser',
};
