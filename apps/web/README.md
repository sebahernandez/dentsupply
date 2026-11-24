# @dentsupply/web

Next.js 16 app for DentSupply. See the root `README.md` ("Web") for routes, the same-origin API proxy, how to run the full stack and the e2e suite.

```bash
pnpm --filter @dentsupply/web dev        # http://localhost:3000 (API_URL defaults to http://localhost:3001)
pnpm --filter @dentsupply/web test       # Vitest + Testing Library
pnpm --filter @dentsupply/web test:e2e   # Playwright (needs the built api and `docker compose up -d --wait`)
```

Read `AGENTS.md` first: this Next.js version differs from older releases; the docs ship in `node_modules/next/dist/docs/`.

## Catalog review (HU-029)

Staff screens for users with the `CATALOG_REVIEWER` platform role. The role is checked by the API on every request; the web only uses `GET /me/capabilities` to decide whether to show the "Revisión de catálogo" link. Everyone else sees the generic "Página no encontrada" page on these routes (the API answers 404), so the feature is not revealed.

| Route                             | Purpose                                                                                                                                                                |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/catalog-review`                 | Review queue (cursor pagination, "Cargar más"): title, supplier/source, reasons as Spanish badges, professional reports with their comment (never who reported).       |
| `/catalog-review/[publicationId]` | Detail: current link and evidence, link history, effective vs automatic vs manual normalization, offer, read-only original versions (raw content shown as plain text). |

Actions on the detail page (each needs a reason; the API enforces it and its error is shown): correct the link (variant picker, level EXACT/POSSIBLE, or "sin clasificar"), correct the normalization (units per pack, pack/unit type, content, brand, mark `AMBIGUOUS_*`/`UNKNOWN_PACK_SIZE` as resolved) and revert a manual decision (confirmation + reason). Nothing edits the original content.

Reusable for the search screens (task 05): `ReportMatchButton` (`src/features/catalog-report`), the professional's "report this match" dialog (optional comment, same answer for a repeated report, handles `PROFILE_INCOMPLETE` and 404).

Grant the role locally (the only way; there is no screen or route for it). The account must exist and have a verified email:

```bash
DATABASE_URL=postgresql://dentsupply:dentsupply@localhost:5432/dentsupply \
  pnpm --filter @dentsupply/catalog cli grant-role --email you@example.test --role CATALOG_REVIEWER
```

To have something in the queue, load the fictitious catalog and an import file (see `data/catalog/README.md`): `load-brands`, `load-canonical`, `register-source`, `run-sync --source <id> --file <items.json>`, `match`.

The Playwright suite seeds its own fictitious catalog in `dentsupply_web_e2e` before the tests (`e2e/global-setup.ts`, through the same CLI) and grants the role to its test users with `grant-role`.
