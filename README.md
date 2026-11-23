# DentSupply

B2B platform for comparing dental supplies and preparing quotation requests (RFQ) in Chile. Dental-only scope. Not an ecommerce.

Start with `docs/DECISIONS.md` and `openspec/changes/mvp-v1/tasks.md`. Agent rules live in `AGENTS.md`.

## Getting started

Prerequisites: Node 22 (`.nvmrc`), pnpm 10, Docker with Compose v2.

```bash
cp .env.example .env     # local development defaults
docker compose up -d     # PostgreSQL 17 (5432) and Redis 7 (6379)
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

Stop infrastructure with `docker compose down` (data is kept in the `postgres_data` volume).
