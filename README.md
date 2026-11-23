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

| App | Port | URL |
| --- | --- | --- |
| `apps/web` (Next.js) | 3000 | http://localhost:3000 |
| `apps/api` (NestJS) | 3001 | http://localhost:3001/health, http://localhost:3001/docs |
| `apps/worker` (BullMQ) | - | consumes the `health` queue from Redis |

Other scripts: `pnpm build`, `pnpm lint`, `pnpm typecheck`, `pnpm test`. Stop infrastructure with `docker compose down` (data is kept in the `postgres_data` volume).
