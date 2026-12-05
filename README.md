# DentSupply

B2B platform for comparing dental supplies and preparing quotation requests (RFQ) in Chile. Dental-only scope. Not an ecommerce.

Start with `docs/DECISIONS.md` and `openspec/changes/mvp-v1/tasks.md`. Agent rules live in `AGENTS.md`.

## Getting started

Prerequisites: Node 22 (`.nvmrc`), pnpm 10, Docker with Compose v2.

```bash
cp .env.example .env     # local development defaults
docker compose up -d     # PostgreSQL 17 (5432), Redis 7 (6379) and Mailpit (SMTP 1025, UI 8025)
pnpm install
pnpm dev                 # runs web, api and worker through Turborepo
```

| App                    | Port | URL                                                      |
| ---------------------- | ---- | -------------------------------------------------------- |
| `apps/web` (Next.js)   | 3000 | http://localhost:3000                                    |
| `apps/api` (NestJS)    | 3001 | http://localhost:3001/health, http://localhost:3001/docs |
| `apps/worker` (BullMQ) | -    | consumes the `health` queue from Redis                   |

Workspace layout: `apps/web`, `apps/api`, `apps/worker`, and shared packages `packages/db` (`@dentsupply/db`, Prisma 7 + PostgreSQL driver adapter), `packages/logger` (`@dentsupply/logger`, pino options with secret redaction) and `packages/tsconfig`.

Scripts (run from the repo root):

| Script                              | What it does                                                                                   |
| ----------------------------------- | ---------------------------------------------------------------------------------------------- |
| `pnpm build`                        | Builds everything; the Prisma client is generated first (Turborepo `db:generate`).             |
| `pnpm lint` / `pnpm typecheck`      | ESLint (web), oxlint (api, worker, packages), `tsc --noEmit` everywhere.                       |
| `pnpm format` / `pnpm format:check` | Prettier (root `.prettierrc`) write / check.                                                   |
| `pnpm test`                         | Unit tests (Vitest in api, worker, logger, web).                                               |
| `pnpm test:e2e`                     | API e2e (compose Postgres) and web e2e: Playwright against the real api, Postgres and Mailpit. |
| `pnpm db:generate` / `db:validate`  | Generate the Prisma client / validate the schema.                                              |
| `pnpm db:migrate` / `db:deploy`     | `prisma migrate dev` / `prisma migrate deploy` (needs `DATABASE_URL`).                         |

First time running web e2e: `pnpm --filter @dentsupply/web exec playwright install chromium`. Start the infrastructure first (`docker compose up -d --wait`); see [Web e2e](#web-e2e).

Health: `GET /health` is liveness (no dependencies); `GET /health/ready` checks PostgreSQL and returns `503` with `{"checks":{"database":"down"}}` when it is unreachable.

Logging: api and worker emit JSON logs through pino (`LOG_LEVEL`, default `info`); pretty output only when `NODE_ENV=development`. The api adds an `x-request-id` per request. `authorization`/`cookie`/`set-cookie` headers and `password`/`token` fields are redacted (see `packages/logger`).

CI lives in `.github/workflows/ci.yml` (format, lint, typecheck, Prisma validate and migrate deploy, tests, build, e2e).

## Identity (apps/api)

Authentication uses [Better Auth](https://www.better-auth.com) on the same PostgreSQL database (Prisma adapter), mounted in NestJS with `@thallesp/nestjs-better-auth`. Better Auth only authenticates: sessions, passwords and Google OIDC. Roles, clinics and ownership checks live in the API domain. Private ids are random UUIDs.

Environment variables (add them to your `.env`; secrets must never be committed):

| Variable                                    | Default (non-production)   | Purpose                                                                                     |
| ------------------------------------------- | -------------------------- | ------------------------------------------------------------------------------------------- |
| `BETTER_AUTH_SECRET`                        | none, required (32+ chars) | Signs cookies. Generate with `openssl rand -base64 48`; never reuse a dev value.            |
| `BETTER_AUTH_URL`                           | `http://localhost:$PORT`   | Public API origin (OAuth redirect URIs).                                                    |
| `WEB_ORIGIN`                                | `http://localhost:3000`    | Trusted browser origin: Origin checks, CORS and the links in emails.                        |
| `SMTP_HOST` / `SMTP_PORT` / `MAIL_FROM`     | Mailpit / `1025` / local   | Outgoing mail. `SMTP_USER`, `SMTP_PASS`, `SMTP_SECURE=true` are optional.                   |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | empty (Google off)         | Enables "Sign in with Google". Redirect URI: `$BETTER_AUTH_URL/auth/oauth/callback/google`. |

Local mail: every email goes to Mailpit (web UI http://127.0.0.1:8025). Tests use an in-memory mailer instead.

Cookies: `HttpOnly`, `SameSite=Lax` and `Secure`. `Secure` is relaxed only when `NODE_ENV` is `development` or `test` and `BETTER_AUTH_URL` is `http://localhost`/`127.0.0.1` (`resolveSecureCookies`); any other environment sends `Secure` cookies. Sessions live in the database: 7 days idle, renewed after 24 hours of use, 30 days absolute from creation. State-changing requests must carry a trusted `Origin` (`WEB_ORIGIN`); CORS allows `GET, POST, PUT, DELETE` from it, so the API uses `PUT`/`DELETE` instead of `PATCH`.

Endpoints (JSON, cookie session; errors carry a stable `code`):

| Area     | Endpoint                                                                                                                                                |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Register | `GET /specialties`, `POST /auth/register`, `POST /auth/verify-email`, `POST /auth/resend-verification`                                                  |
| Sessions | `POST /auth/login`, `POST /auth/logout`, `GET /sessions`, `DELETE /sessions/:id`, `POST /sessions/revoke-others`                                        |
| Recovery | `POST /auth/forgot-password`, `POST /auth/reset-password`                                                                                               |
| Profile  | `GET /me`, `GET\|PUT /users/:userId/profile` (own id only, else 404), `POST /me/email-change`, `POST /email-change/confirm`, `POST /me/password/create` |
| Google   | `POST /auth/oauth/sign-in/social` and `GET /auth/oauth/callback/google` (Better Auth), `POST /me/google/link`, `DELETE /me/google`                      |

Better Auth's own HTTP handler is mounted at `/auth/oauth` and restricted to the two Google routes above; every other Better Auth route answers 404. Accounts created with Google must set their dental specialty (`PUT /users/:userId/profile`) before any other endpoint: until then the API answers `403 PROFILE_INCOMPLETE`. A Google identity is never linked to an existing account automatically; linking is explicit and needs an active session. Rate limiting and breached-password checks are still open decisions and are not implemented.

## Catalog ingestion (packages/catalog, apps/worker)

`@dentsupply/catalog` holds the pure catalog domain (deterministic normalizer, offers, sanitizer), the ingestion service behind a `PublicationFeed` port, and the Prisma adapters. Sources (suppliers, sources, sync runs), publications with immutable versions, offers with history and the brand dictionary live in the `catalog` migration. `publication_versions` is append-only: a database trigger rejects UPDATE and DELETE. Runs of one source are serialized with a PostgreSQL advisory lock.

- Run a file import locally: `pnpm --filter @dentsupply/catalog cli run-sync --source <id> --file <items.json>` (also `register-source`, `load-brands`, `renormalize`, `suspend-supplier`; `DATABASE_URL` required). Through the queue: the worker consumes `catalog.sync-run` (files only from `CATALOG_IMPORT_DIR`, default `data/imports`) and `pnpm --filter @dentsupply/worker catalog:enqueue --source <id> --file <name>` enqueues one.
- Import file and brand dictionary formats: `data/catalog/README.md`.
- `pnpm test:e2e` also runs the catalog integration suite against its own database `dentsupply_catalog_e2e` (`CATALOG_E2E_DATABASE_URL` to override; created and migrated automatically).

## Canonical catalog, matching and review (task 06b)

- `data/catalog/canonical.json` is the versioned canonical catalog (categories, products, variants). `pnpm --filter @dentsupply/catalog cli load-canonical` loads it idempotently (audited, nothing is ever deleted: removed entries are deactivated and reported) and then re-matches every publication. Format: `data/catalog/README.md`.
- Matching is rule-based and explainable (`MATCHING_RULES_VERSION`), runs after every sync run (the `catalog.sync-run` job chains it) and after a canonical load; `catalog.match` job and `cli match [--source <id>]` run it on demand. Current links live in `publication_match_links` (partial unique index: one current link per publication; history kept with `validFrom`/`validTo`).
- Staff review (HU-029): platform role `CATALOG_REVIEWER`, granted only from the server with `pnpm --filter @dentsupply/catalog cli grant-role --email <email> --role CATALOG_REVIEWER` (also `revoke-role`, `list-roles`; audited). API: `GET /catalog-review/queue`, `GET /catalog-review/publications/:id`, `PUT .../link`, `PUT .../normalization`, `POST .../revert`; professionals report with `POST /catalog/publications/:id/report`. Anyone without the role gets 404. `GET /me/capabilities` tells the caller (only them) whether to show the review entry (`{ catalogReview: boolean }`). The web screens are `/catalog-review` and `/catalog-review/:publicationId` (see `apps/web/README.md`); the detail also returns the current offer.

## Suppliers (slice 7a: HU-038..HU-041)

- Account types: `PROFESSIONAL` (needs a specialty) or `SUPPLIER` (none), chosen at sign-up (Google accounts choose on first sign-in) and immutable (API check plus a database trigger). Existing users with a specialty were migrated to `PROFESSIONAL`; Google accounts that never completed their profile keep a null type and choose it when they finish. Routes for the other type answer `403 ACCOUNT_TYPE_NOT_ALLOWED`.
- Staff role `PLATFORM_ADMIN`: `pnpm --filter @dentsupply/catalog cli grant-role --email <email> --role PLATFORM_ADMIN` (also `revoke-role`; audited). Staff routes live under `/platform/*` and answer 404 to everyone else.
- Subscription periods are registered by hand (`POST /platform/suppliers/:id/subscription-periods`, dates in America/Santiago, half-open, no overlap by a PostgreSQL exclusion constraint). The worker job `subscription.sweep` (every minute) expires, reactivates and sends the 14/3-day reminders; it also drains the `sync_requests` outbox into the `catalog.sync-run` queue. The worker needs the same `SMTP_*`/`MAIL_FROM` variables as the API.
- Sources registry (HU-030, slice 7b): `PLATFORM_ADMIN` registers and manages sources under `/platform/sources` (`POST` register, `GET` list/detail, `POST :id/activate` records the permission evidence of a PUBLIC source, `POST :id/pause` and `:id/resume` with a mandatory reason). A PUBLIC source starts `PENDING_VERIFICATION` and never syncs until a person verified it; terms-of-use evidence expires after 90 days; one PUBLIC source per domain. Every change of state is audited.
- Sync orchestration (HU-036): `catalog.sync-run` jobs retry only transient errors (network, timeout, 5xx, 429 honoring `Retry-After`), up to 5 attempts with exponential backoff and random variation; permanent errors (401/403/404) are not retried and revoke or pause the source; exhausted retries, robots.txt pauses and revocations email the `PLATFORM_ADMIN` users (at most one per source and reason every 24 hours). The scheduler (`catalog.schedule-syncs`, every 10 minutes) requests a full reconciliation of private integrations every 24 hours and at most one sync a day for public sources. Re-derive a source from its stored originals with `pnpm --filter @dentsupply/catalog cli remap --source <id>` (or the `catalog.remap` job).
- Outbound HTTP (HU-032): every call to a store or a public site goes through `@dentsupply/egress` (https only, private/loopback/link-local ranges blocked, DNS pinned to the validated address, redirects re-validated). The honest User-Agent is `DentSupplyBot/1.0 (+<WEB_ORIGIN>/bot)`. `EGRESS_TEST_ALLOW_HOSTS` (comma-separated `host:port`) lets tests reach local mock servers and is honored ONLY when `NODE_ENV=test`.

## Shopify connector (slice 7c: HU-031)

Code: `packages/integrations` (credential cipher, OAuth, GraphQL client, connector, webhooks), the pure mapper `shopify@1` in `packages/catalog`, the routes in `apps/api/src/integrations` and the queue jobs in `apps/worker`. Details and the Shopify settings of a pilot supplier are in `packages/integrations/README.md`.

- Pilot distribution is **custom: one Shopify app per supplier**. A `PLATFORM_ADMIN` registers the supplier's client id and client secret (`PUT /platform/suppliers/:supplierId/shopify-app`; the secret is stored encrypted and never returned). The supplier's `OWNER` or `MANAGER` (subscription in force) then connects with `POST /suppliers/:supplierId/integrations/shopify/connect { "shop": "tienda.myshopify.com" }`, approves in Shopify, and Shopify returns to `GET /integrations/shopify/callback`.
- Shopify pins: Admin **GraphQL** API `2026-10` (no REST), scopes `read_products,read_inventory` (read-only; never a write scope), non-embedded app (authorization code grant) with an **expiring offline token** that is refreshed before it lapses.
- Webhooks arrive at `POST /webhooks/shopify` (public: nothing is processed unless the HMAC-SHA256 of the raw body verifies with the supplier's client secret; otherwise 401). They are de-duplicated by `X-Shopify-Webhook-Id`, out-of-order ones are discarded per product (`X-Shopify-Triggered-At`), and a valid product/inventory event only queues a refresh that the worker reads from the API (`catalog.shopify-refresh`). `app/uninstalled` and `shop/redact` end the connection; `customers/data_request` and `customers/redact` are acknowledged (no customer data is ever requested or stored).
- **The mandatory compliance webhook URLs (`customers/data_request`, `customers/redact`, `shop/redact`) and the app's redirect URL are configured in the app's settings in the Shopify Dev Dashboard, not through the API**: point all three at `<API_PUBLIC_URL>/webhooks/shopify` and the redirect URL at `<API_PUBLIC_URL>/integrations/shopify/callback`. The product, inventory and uninstall subscriptions are created through the API after every install.
- Environment variables:

| Variable                        | Default           | Purpose                                                                                                                                                                    |
| ------------------------------- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CREDENTIALS_ENCRYPTION_KEY`    | none, required    | AES-256-GCM key of the stored Shopify secrets: 32 random bytes in base64 (`openssl rand -base64 32`). Required by the **api and the worker**; keep it out of the database. |
| `CREDENTIALS_ENCRYPTION_KEY_ID` | `k1`              | Id written as a prefix of every ciphertext (allows a later key rotation).                                                                                                  |
| `API_PUBLIC_URL`                | `BETTER_AUTH_URL` | Public URL Shopify reaches the API on (callback and webhooks). Behind the web proxy it is `<web origin>/api`; it must be https in production.                              |

## Search backend (task 05a: HU-001..HU-006)

`apps/api/src/search` searches the catalog with PostgreSQL only (`unaccent` + `pg_trgm`, enabled by the `search` migration; `f_unaccent`/`search_fold` are the immutable wrappers behind the GIN trigram indexes). Results are grouped by canonical variant (offers = current ACTIVE publications linked EXACT or POSSIBLE) plus unclassified ACTIVE publications ("sin clasificar", no level); ALTERNATIVE results come from `AlternativesService` in a separate `alternatives` section with the non-equivalence warning key and are never preselectable. Only `EXACT` offers have `preselectable: true`. Ranking depends on relevance only (an exact GTIN/manufacturer code/SKU first; ties break on name and id; the supplier kind is never read). 20 results per page.

Environment variables (add them to your `.env`; `.env.example` is yours to edit):

| Variable                | Default                         | Purpose                                                                                                                                       |
| ----------------------- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `VISITOR_COOKIE_SECRET` | none, required (32+ chars)      | HMAC key of the anonymous visitor cookie and of query fingerprints. `openssl rand -base64 48`.                                                |
| `IP_HASH_SECRET`        | none, required (32+ chars)      | HMAC key of stored IP hashes. Different from the one above.                                                                                   |
| `TRUSTED_PROXY_IPS`     | loopback in dev/test, else none | API: peers (IPs or CIDR ranges) whose `X-Forwarded-For` is honored. In production set it to the web server address(es). Empty = trust nobody. |
| `TRUSTED_PROXY_HOPS`    | `0`                             | Web: number of reverse proxies in front of Next.js (TLS terminator, load balancer). Production behind one proxy: `1`.                         |

Endpoints (JSON; errors carry a stable `code`; the search text travels in the POST body, never in the URL):

| Endpoint                                                                                                                  | Who                     | Notes                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /search` `{ query, filters?, page? }`                                                                               | anonymous or signed in  | Anonymous: quota + `dentsupply.visitor` cookie. Signed in: no quota, page 1 is saved in the history. `403 QUOTA_EXHAUSTED` when blocked, `503 SEARCH_FAILED` on a failure. |
| `GET /search/quota`                                                                                                       | anonymous or signed in  | Remaining anonymous searches (`quota: null` for signed-in users). Never consumes.                                                                                          |
| `GET /search/pending`, `POST /search/pending/accept`, `DELETE /search/pending`                                            | verified signed-in user | The query this browser could not run (24 h). Offered, never auto-executed; accepting runs it and saves it in the history; dismissing deletes it.                           |
| `GET /search/history`, `DELETE /search/history`, `DELETE /search/history/:entryId`, `POST /search/history/:entryId/rerun` | owner only              | Private history (text, filters, date, result count). Other users and clinic ADMINs get 404. Re-run creates a new entry. No expiry (retention is an open decision).         |

Anonymous quota (HU-001): exactly 2 valid searches (>= 2 useful characters, no error, >= 1 result), once, never renewed. State is in the database only: `anonymous_visitors` (counter), `anonymous_search_fingerprints` (searches already paid for: repeating or paginating one never consumes), `anonymous_ip_searches` (HMAC of the network, rolling 24 h cap of 10; IPv6 is counted by /64). Consumption is atomic: one transaction locks the visitor row (`FOR UPDATE`) and then an advisory lock on the IP hash. The `dentsupply.visitor` cookie is `<uuid>.<hmac>`, `HttpOnly`, `SameSite=Lax`, one year, `Secure` except dev/test over `http://localhost`; a bad signature means a new visitor. A refused search is saved as the visitor's single pending query (24 h).

Client IP: Next.js does not expose the socket address to route handlers and keeps a client-supplied `X-Forwarded-For`, so `apps/web/src/lib/upstream-headers.ts` rebuilds the header from the entry `TRUSTED_PROXY_HOPS` places from the right (what the first trusted proxy appended) and drops `X-Real-IP`/`Forwarded`. The API only honors `X-Forwarded-For` from `TRUSTED_PROXY_IPS` and walks the chain from the right until the first untrusted address. In production Next.js must sit behind a proxy that appends the peer address and `TRUSTED_PROXY_HOPS` must say so; with `0` (local development) a browser talking to Next.js directly can still choose its address.

Contact channels (HU-005): `supplier_contact_channels` (WHATSAPP, EMAIL, PHONE, PRODUCT_PAGE). `ContactChannelsService.register` validates and normalizes on write (task 07 will call it), and every read validates again: only `https`, `mailto`, `tel` and WhatsApp (`wa.me`, `api.whatsapp.com`) links are returned. The product page is the publication's own https URL. The prefilled message carries only the product name and code. Nothing records who opened a channel.

Logs (HU-006): request bodies are never logged and the request logger drops the query string, the peer address and `X-Forwarded-For`. Each search writes one line with `event`, `outcome` (`results`, `no_results`, `blocked`, `error`), `resultCount`, `durationMs` and the request id; an unexpected error is reduced to its class name. A failure answers `503 SEARCH_FAILED` with the `x-request-id` as `requestId` and `retryable: true`, never as an empty result.

Retention: the worker (`search.cleanup`, hourly, BullMQ repeatable job) deletes IP hashes older than 30 days and expired pending queries (`cleanupSearchData` in `@dentsupply/db`).

Freshness: HU-034/HU-035 are not defined yet, so there is no age threshold. An offer is `stale` only when the latest finished sync of its source started after the offer was last verified and ended FAILED or PARTIAL. `coverage` is `partial` (with the names in `partialSources`) when a source involved in the results has such a sync.

## Private lists: upload, extraction, review (task 08a: HU-016..HU-023)

Backend and worker (task 08a); the screens are described under "Private lists screens" in the Web section (task 08b).

- **Modules**: `packages/ingestion` (domain rules, extractors, ports and adapters, processing service), `apps/api/src/lists` (HTTP: upload, items, confirmation, versions) and `apps/worker/src/ingestion-jobs.ts` (BullMQ `ingestion` queue).
- **Privacy**: every route is scoped to the caller (`ownerId`); another user, a clinic ADMIN included, gets the same 404 as a missing list. Only PROFESSIONAL accounts. All routes are registered in the isolation suite.
- **Extraction without third parties**: XLSX, CSV, pasted text and text PDF use deterministic parsers; JPG/PNG/WEBP and scanned PDFs use local OCR (Tesseract compiled to WebAssembly through `tesseract.js`, Spanish model from `@tesseract.js-data/spa`). No system binary, no network and no external API: the OCR runs inside the worker process, so the worker image needs nothing besides `pnpm install`. PDF pages are rasterized with `pdfjs-dist` + `@napi-rs/canvas` (prebuilt binaries).
- **Storage**: S3-compatible private bucket. `docker compose up -d rustfs` starts RustFS on `127.0.0.1:9000` (MinIO no longer publishes images). Set the `S3_*` variables of `.env.example`; `S3_AUTO_CREATE_BUCKET=true` creates the bucket at startup in development only. Download links are signed for 5 minutes after checking the owner.
- **Flow**: the API stores the file, records a `list_processing_requests` row (outbox) and the worker drains it into the queue (job id = request id). Transient errors retry with exponential backoff up to 3 attempts; the 10-minute limit is enforced by a deadline in the run and by a sweep. Only the run holding the list's `processingToken` may write results, which makes runs idempotent and lets a delete cancel a run.
- **Offer search of a confirmed version (HU-021)**: confirming only freezes the version and records a `version_search_requests` row in the same transaction; the worker runs `ingestion.search-version` with the shared engine of `packages/search` (same retries, token guard and 10-minute sweep). Poll `GET /lists/:id/versions/:n` for `searchStatus` (PENDING, RUNNING, DONE, PARTIAL, FAILED) and each item's `searchStatus`; `POST .../refresh-results` re-searches only unfinished items (or all when everything is DONE).
- **Tests**: `pnpm --filter @dentsupply/ingestion test` (unit + real Tesseract and pdf.js; the real S3 test is skipped when the compose storage is down), `pnpm --filter @dentsupply/api test:e2e` (needs Postgres), `pnpm --filter @dentsupply/worker test:e2e` (needs Redis).

## Dual comparison and RFQ drafts (task 09a: HU-043..HU-050)

Backend only (the screens are task 09b). No worker and no new infrastructure: everything runs inside the request.

- **Modules**: `packages/comparison` (pure domain: exact-decimal pack math, eligibility, both strategies, selection, RFQ text and contact links; reads the stored search of a version) and `apps/api/src/comparison` (HTTP and persistence). Tables `comparison_runs`, `comparison_approvals`, `comparison_variant_choices`, `comparison_selections`, `rfq_drafts`, `rfq_draft_opens`; a trigger rejects every UPDATE of a run.
- **Source of truth**: a run uses ONLY the offers stored in the confirmed version (`search` of each item); the catalog is never queried. To compare with current prices, refresh the version search first (HU-021).
- **Supplier id**: `OfferView` now carries `supplierId`, `code` and `brand`. A version searched before that has offers without `supplierId`: comparing it answers `409 SEARCH_RESULTS_OUTDATED` (refresh the results and compare again); suppliers are never grouped by name.
- **Variants (HU-044/HU-046)**: an item whose stored search returns more than one catalog variant does not take part in any strategy (reason `CHOOSE_VARIANT`, warning `VARIANT_CHOICE_REQUIRED`) until the owner chooses acceptable variants (`PUT/DELETE .../items/:itemId/variant-choices`, `GET .../variant-choices`). The choice follows the approvals lifecycle (per item and version, kept on refresh, never copied to a new version, audited, stored in each run as `variantChoicesUsed`). A chosen variant that no longer appears has no effect (`VARIANT_CHOICE_UNAVAILABLE`). Offers outside any variant (unclassified, alternatives) are not variant-gated: they follow only the HU-046 approval rules, but never while the item waits for a choice. A single variant needs no choice.
- **Concurrency**: the version/owner pair is serialized with a PostgreSQL advisory lock; a request that arrives while another is computing waits and returns the same run.
- **Privacy**: every route hangs from `/lists/:listId` and is scoped to the caller; others (a clinic ADMIN included) get the same 404. All routes are in the isolation suite.
- **Never**: sums shipping, applies a tax rate, converts currency, invents price, stock or delivery, or sends anything. A draft has no "sent" state; the server only returns links (`wa.me`, `mailto`) that the user opens, and a private record of each opening.
- **Tests**: `pnpm --filter @dentsupply/comparison test` (unit), `pnpm --filter @dentsupply/api test:e2e` (needs Postgres).

## Web (apps/web)

Next.js 16 (App Router, Cache Components) with Tailwind and shadcn/ui (base-nova style). Pages are thin server components that render client **containers** (`src/features/*/*-container.tsx`: data fetching, API-error mapping, navigation) wrapping **presentational** components (forms, tables, views that only receive props). All UI copy is Spanish; every API error code maps to its message in one place (`src/lib/errors/messages.ts`), the typed API client lives in `src/lib/api/`.

### Full stack locally

```bash
docker compose up -d --wait      # Postgres, Redis, Mailpit
pnpm db:deploy                   # apply migrations (DATABASE_URL in .env)
pnpm dev                         # web :3000 + api :3001 (+ worker)
```

Emails (verification, recovery, email change, invitations) land in Mailpit: http://127.0.0.1:8025. Google sign-in appears only when the API has `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`.

### Same-origin proxy and cookies

The browser only talks to the web origin. `src/app/api/[...path]/route.ts` forwards `/api/<path>` to `<API_URL>/<path>` (`API_URL`, default `http://localhost:3001`, read at runtime by the web server) passing cookies, `Origin` and bodies untouched and returning every `Set-Cookie` as is. So the session cookie (`HttpOnly`, `SameSite=Lax`) is first-party on the web origin and the API's Origin check sees `WEB_ORIGIN` (it must equal the web origin, `http://localhost:3000` locally). No API security setting is relaxed. `src/app/auth/oauth/[...path]/route.ts` does the same for the Google callback: in production set `BETTER_AUTH_URL` to the public web origin (and the Google redirect URI to `<web origin>/auth/oauth/callback/google`); locally `BETTER_AUTH_URL=http://localhost:3001` works because cookies are shared across ports on `localhost`.

`GET /auth/providers` (public, API) tells the UI whether Google is configured.

### Routes

| Route                                 | Purpose                                                                                                       | Stories               |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------- | --------------------- |
| `/`                                   | Landing with the search box; signed-in users are sent on to `/clinics`                                        | HU-001                |
| `/search?q=&brand=&attr.<key>=&page=` | Results for anonymous visitors (2 free searches) and signed-in users; query, filters and page live in the URL | HU-001 HU-003..HU-006 |
| `/history`                            | Private search history: repeat, delete one, delete all                                                        | HU-003                |
| `/sign-up`                            | Registration, generic "Revisa tu correo", resend verification                                                 | HU-007                |
| `/verify-email?token=`                | Email link (single use); invalid link offers a resend                                                         | HU-007                |
| `/sign-in`                            | Password and "Continuar con Google"; unverified account -> resend                                             | HU-007 HU-008 HU-009  |
| `/auth/error`                         | Landing for Better Auth errors (`?error=`)                                                                    | HU-008                |
| `/complete-profile`                   | Specialty for Google-created accounts (`PROFILE_INCOMPLETE`)                                                  | HU-008                |
| `/forgot-password`                    | Generic recovery request                                                                                      | HU-010                |
| `/reset-password?token=`              | Reset link and "create password" link (same API route)                                                        | HU-010 HU-011         |
| `/profile`                            | Name, specialty, email change, password, Google link, sessions                                                | HU-009 HU-011         |
| `/confirm-email-change?token=`        | Email change link (single use)                                                                                | HU-011                |
| `/clinics`, `/clinics/new`            | My clinics, create clinic                                                                                     | HU-012 HU-014         |
| `/clinics/[clinicId]`                 | Members (any member); roles, removal, invitations (ADMIN); leave                                              | HU-013 HU-014 HU-015  |
| `/accept-invitation?token=`           | Invitation landing: sign in or sign up and come back, accept, reject                                          | HU-013 HU-014         |
| `/lists`                              | My lists (PROFESSIONAL): upload a file or pasted text, status, delete                                         | HU-016 HU-017 HU-022  |
| `/lists/[listId]`                     | Processing status, review and autosaved editing of the draft, errors, confirmation                            | HU-017..HU-023        |
| `/lists/[listId]/versions/[n]`        | Confirmed version, read only: background offer search, refresh, version history                               | HU-021 HU-022         |

The auth gate (`RequireSession`) only decides where to navigate (to `/sign-in?next=...` or `/complete-profile`); the API authorizes every call. `next` is accepted only as a same-origin path.

### Private lists screens (task 08b)

`src/features/lists/`. The list screen polls `GET /lists/:id` every 2 s while the list is UPLOADED or PROCESSING (`usePolledResource`, `aria-live="polite"` status); a confirmed version polls `GET /lists/:id/versions/:n` while its `searchStatus` is PENDING or RUNNING. An item shows "Sin resultados" only when its search is DONE with outcome NO_RESULTS; a pending or failed item never does, and a refresh keeps the previous results with the date of that search while it says it is updating. Offers inside a version reuse the search result components (`features/search`). Errors show the API's reference code when it sends one and never a technical detail. The original file is opened through the 5-minute signed link in a new tab (the API answers it as an attachment, so it cannot be shown side by side).

### Web e2e

`pnpm test:e2e` (or `pnpm --filter @dentsupply/web test:e2e`) starts the built API on :3101 (`NODE_ENV=test`, test-only `BETTER_AUTH_SECRET`, SMTP to Mailpit, Google disabled) and the built web on :3100 through Playwright's `webServer`, and reads emails through Mailpit's HTTP API (`MAILPIT_URL`, default `http://localhost:8025`). It uses its own database `dentsupply_web_e2e` on the compose Postgres (`E2E_DATABASE_URL` to override; created and migrated automatically) because the API e2e suite truncates `dentsupply`. Every test uses unique emails. The suite also needs RustFS (`docker compose up -d rustfs`; the API stores uploaded lists there). `playwright.config.ts` defaults to the compose development credentials and creates the `dentsupply-e2e` bucket; set `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID` and `S3_SECRET_ACCESS_KEY` to override. The worker does not run in this suite: the states it would produce for lists (extracted items, failures, search results) are written to the database by `e2e/support/lists.ts`. Not covered end to end: the real Google redirect (no Google in e2e); the unit tests and DB-seeded states cover its UI.

Stop infrastructure with `docker compose down` (data is kept in the `postgres_data` volume).
