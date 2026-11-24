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

| Route                          | Purpose                                                              | Stories              |
| ------------------------------ | -------------------------------------------------------------------- | -------------------- |
| `/`                            | Landing; signed-in users are sent on to `/clinics`                   | -                    |
| `/sign-up`                     | Registration, generic "Revisa tu correo", resend verification        | HU-007               |
| `/verify-email?token=`         | Email link (single use); invalid link offers a resend                | HU-007               |
| `/sign-in`                     | Password and "Continuar con Google"; unverified account -> resend    | HU-007 HU-008 HU-009 |
| `/auth/error`                  | Landing for Better Auth errors (`?error=`)                           | HU-008               |
| `/complete-profile`            | Specialty for Google-created accounts (`PROFILE_INCOMPLETE`)         | HU-008               |
| `/forgot-password`             | Generic recovery request                                             | HU-010               |
| `/reset-password?token=`       | Reset link and "create password" link (same API route)               | HU-010 HU-011        |
| `/profile`                     | Name, specialty, email change, password, Google link, sessions       | HU-009 HU-011        |
| `/confirm-email-change?token=` | Email change link (single use)                                       | HU-011               |
| `/clinics`, `/clinics/new`     | My clinics, create clinic                                            | HU-012 HU-014        |
| `/clinics/[clinicId]`          | Members (any member); roles, removal, invitations (ADMIN); leave     | HU-013 HU-014 HU-015 |
| `/accept-invitation?token=`    | Invitation landing: sign in or sign up and come back, accept, reject | HU-013 HU-014        |

The auth gate (`RequireSession`) only decides where to navigate (to `/sign-in?next=...` or `/complete-profile`); the API authorizes every call. `next` is accepted only as a same-origin path.

### Web e2e

`pnpm test:e2e` (or `pnpm --filter @dentsupply/web test:e2e`) starts the built API on :3101 (`NODE_ENV=test`, test-only `BETTER_AUTH_SECRET`, SMTP to Mailpit, Google disabled) and the built web on :3100 through Playwright's `webServer`, and reads emails through Mailpit's HTTP API (`MAILPIT_URL`, default `http://localhost:8025`). It uses its own database `dentsupply_web_e2e` on the compose Postgres (`E2E_DATABASE_URL` to override; created and migrated automatically) because the API e2e suite truncates `dentsupply`. Every test uses unique emails. Not covered end to end: the real Google redirect (no Google in e2e); the unit tests and DB-seeded states cover its UI.

Stop infrastructure with `docker compose down` (data is kept in the `postgres_data` volume).
