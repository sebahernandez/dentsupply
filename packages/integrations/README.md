# @dentsupply/integrations

Private store integrations (HU-031, slice 7c). Today: Shopify. WooCommerce (7d) will live beside it.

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
