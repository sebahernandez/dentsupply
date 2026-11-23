# @dentsupply/web

Next.js 16 app for DentSupply. See the root `README.md` ("Web") for routes, the same-origin API proxy, how to run the full stack and the e2e suite.

```bash
pnpm --filter @dentsupply/web dev        # http://localhost:3000 (API_URL defaults to http://localhost:3001)
pnpm --filter @dentsupply/web test       # Vitest + Testing Library
pnpm --filter @dentsupply/web test:e2e   # Playwright (needs the built api and `docker compose up -d --wait`)
```

Read `AGENTS.md` first: this Next.js version differs from older releases; the docs ship in `node_modules/next/dist/docs/`.
