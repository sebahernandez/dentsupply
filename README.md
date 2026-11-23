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

| Script                              | What it does                                                                           |
| ----------------------------------- | -------------------------------------------------------------------------------------- |
| `pnpm build`                        | Builds everything; the Prisma client is generated first (Turborepo `db:generate`).     |
| `pnpm lint` / `pnpm typecheck`      | ESLint (web), oxlint (api, worker, packages), `tsc --noEmit` everywhere.               |
| `pnpm format` / `pnpm format:check` | Prettier (root `.prettierrc`) write / check.                                           |
| `pnpm test`                         | Unit tests (Vitest in api, worker, logger).                                            |
| `pnpm test:e2e`                     | API e2e (needs the compose Postgres) and the Playwright smoke test (builds web first). |
| `pnpm db:generate` / `db:validate`  | Generate the Prisma client / validate the schema.                                      |
| `pnpm db:migrate` / `db:deploy`     | `prisma migrate dev` / `prisma migrate deploy` (needs `DATABASE_URL`).                 |

First time running web e2e: `pnpm --filter @dentsupply/web exec playwright install chromium`.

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

Stop infrastructure with `docker compose down` (data is kept in the `postgres_data` volume).
