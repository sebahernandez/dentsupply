# @dentsupply/integrations

Private store integrations (HU-031, slice 7c; HU-032, slice 7d). Today: Shopify and WooCommerce.

## What is here

- `src/crypto/credential-cipher.ts`: AES-256-GCM for secrets at rest. Random 12-byte IV per encryption, 16-byte tag, AAD bound to `(credential id, owner id, purpose)`, key from `CREDENTIALS_ENCRYPTION_KEY` (32 bytes, base64, no default). The stored text is `<keyId>.<iv>.<tag>.<ciphertext>`: the key id prefix lets a later rotation decrypt old rows with their key while new ones use the current one. Errors are fixed codes; they never carry plaintext, ciphertext or keys.
- `src/shopify/*`:
  - `constants.ts`: pinned API version (`2026-10`), scopes, webhook topics.
  - `domain.ts`, `hmac.ts`, `state-store.ts`, `oauth.ts`, `install-service.ts`: the authorization code grant (shop `^[a-z0-9][a-z0-9-]*\.myshopify\.com$`, single-use `state` bound to supplier + user + session, constant-time callback HMAC, granted scopes must equal the requested ones).
  - `credentials.ts`: the supplier's app secret and the shop's token, encrypted; refreshes the expiring offline token (one refresh at a time per source).
  - `graphql-client.ts`, `operations.ts`: the GraphQL Admin API client. Operations were validated against the `2026-10` schema; they only ask for products, variants and inventory (never customers or orders).
  - `connector.ts`: the `SyncConnector` (full reconciliation with cursor pagination) and the single-product feed. Raw GraphQL nodes are stored as the original; the pure mapper `shopify@1` lives in `@dentsupply/catalog`.
  - `webhook-service.ts`, `refresh-service.ts`: HMAC verification over the raw body, de-duplication, ordering, queued refreshes.
- Every outbound call goes through `@dentsupply/egress` (SSRF-safe). Nothing here calls `fetch`, `undici` or `node:http(s)` directly (a test enforces it).

## Decisions worth knowing

- **Expiring offline tokens.** Custom apps created from 2026-12-01 must use expiring tokens and older ones accept them, so the install asks for `expiring=1` and the token (1 hour) is refreshed with the 90-day refresh token before it lapses. A rejected refresh token is a permanent `401/403`-style failure: the source becomes `REVOKED`.
- **`read_inventory` is kept.** `ProductVariant.inventoryQuantity` and `InventoryItem.tracked` only need `read_products`, but the `inventory_levels/update` webhook topic requires `read_inventory`, and a stock change does not fire `products/update`.
- **Quantities** come from `ProductVariant.inventoryQuantity` (the sellable total). A variant whose inventory is tracked gives its quantity (stock `CONFIRMED`); an untracked one only says it can be sold (`REPORTED`); a draft or archived product is out of stock.
- **Throttling.** `THROTTLED` answers (HTTP 200) are waited out in place when the bucket refills in a few seconds; otherwise they are raised as a transient failure whose `Retry-After` is the computed wait, so the queue's backoff never undercuts it.
- **Webhook refreshes** are `PRODUCT`-scoped sync runs: they never mark anything missing and do not count for the freshness of the source or for scheduling.

## Creating the Shopify app of a pilot supplier

1. In the Shopify Dev Dashboard (`dev.shopify.com`), create an app **for that supplier's organization** (custom distribution, one app per supplier; no review needed).
2. App setup: _App URL_ may be the web origin; _Redirect URL_: `<API_PUBLIC_URL>/integrations/shopify/callback`; scopes `read_products,read_inventory`; API version `2026-10`; embedded: off.
3. **Compliance webhooks are configured in the app settings, not through the API:** set the three mandatory URLs (`customers/data_request`, `customers/redact`, `shop/redact`) to `<API_PUBLIC_URL>/webhooks/shopify`.
4. Copy the client id and client secret. A `PLATFORM_ADMIN` registers them with `PUT /platform/suppliers/:supplierId/shopify-app`.
5. Install the app on the supplier's store through the platform connect flow (OWNER or MANAGER). To revoke, disconnect in the panel and uninstall the app from the store.

## WooCommerce (HU-032)

- `src/woocommerce/*`:
  - `store-url.ts`: a store is an https site root (no port, path, userinfo or IP literal), normalized to its origin.
  - `connection-store.ts`: the single-use connection token. It is the `user_id` of `/wc-auth/v1/authorize`: 256 random bits in hex, stored only as a SHA-256 hash, valid 15 minutes, burned atomically (`UPDATE ... WHERE usedAt IS NULL AND expiresAt > now`), bound to supplier, user, session (hash) and the registered store origin. It is never a real user id.
  - `install-service.ts`: `start` checks the URL against the SSRF policy (a HEAD of `/wp-json/` through the egress client) BEFORE the merchant is redirected; `receiveCallback` burns the token, requires `key_permissions === "read"`, validates the keys against the REGISTERED origin (`GET /products?per_page=1`, HTTP Basic over https in the `Authorization` header) and only then stores them encrypted, activates the source and queues a full sync; `outcomeForBrowser` serves the `return_url`.
  - `credentials.ts`: the keys, AES-256-GCM with AAD (row, source, purpose `woocommerce-keys`). Keys stored for an origin other than the source's domain are never sent anywhere (`ORIGIN_MISMATCH`).
  - `rest-client.ts`: the `wc/v3` client (Basic auth, pagination by `X-WP-TotalPages`, store currency from `settings/general` with a `system_status` fallback). HTTP errors use the shared taxonomy: 401/403 permanent (the source is revoked), 429/5xx transient.
  - `connector.ts`: the `SyncConnector`. FULL reads every published product (variations of variable products included) and may declare publications missing; INCREMENTAL reads `modified_after` (GMT, `dates_are_gmt=true`) = start of the last COMPLETED run minus a 2 minute overlap and never declares anything missing. The pure mapper `woocommerce@1` lives in `@dentsupply/catalog`.
- No webhooks in the pilot (creating them through the API needs write access). The worker schedules an incremental read every hour and a full reconciliation every 24 hours.

### Known limits

- Only a site root is accepted (WordPress in a subdirectory is not supported yet).
- A variation edited alone through the API may not change its parent's `modified` date: the daily reconciliation picks it up.
- A product moved from published to draft is noticed by the daily reconciliation (an incremental read only lists published products).
- Prices do not say whether they include tax: the tax status stays unknown.
