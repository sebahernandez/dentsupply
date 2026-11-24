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

## Search (HU-001..HU-006)

| Route                                 | Who                 | Purpose                                                                                                                                                                                     |
| ------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/` (search box)                      | anyone              | Opens `/search?q=...`. Anonymous visitors see how many free searches are left.                                                                                                              |
| `/search?q=&brand=&attr.<key>=&page=` | anonymous or signed | Results. The URL holds query, filters and page (bookmarkable, back/forward work). Not behind `RequireSession`: the API decides (quota for anonymous visitors, history for signed-in users). |
| `/history`                            | signed-in           | Private history (newest first): text, filters, date, result count; repeat (new entry, current catalog), delete one, delete all (confirmation).                                              |

Behavior worth knowing:

- Results are grouped by product variant; every offer shows its level badge with a plain explanation (`EXACT`, `POSSIBLE`, `ALTERNATIVE`, or "Sin clasificar" with no level), source, last verification date, "Desactualizado" when its source failed its last sync, and price/stock/shipping through the same helpers as the catalog review (`describePrice`, `describeStock`, `describeShipping`: «Precio por consultar», «Stock desconocido», «Despacho por confirmar con el proveedor»). The price per unit appears only when the API sends it. "Ver detalle y contacto" opens the evidence (rule, compared fields, unconfirmed attributes) and the contact channels. Alternatives are a separate section with the non-equivalence warning. A partial-coverage banner names the failed sources.
- Contact (HU-005): only the channels the API sends (and whose scheme is `https`, `mailto` or `tel`) are listed, as plain links with `target="_blank" rel="noopener noreferrer"`. Nothing opens on its own; after a click the page says «Se abrió …» and never that a message was sent or received. The web does no tracking of clicks.
- Errors (HU-006): a failed search shows a message, the request id as "Código de referencia" and "Reintentar"; it is never drawn as "Sin resultados". `QUOTA_EXHAUSTED` shows the sign-up invitation instead of results.
- Pending query (HU-002): `PendingSearchContainer` (inside `AppShell`) asks `GET /search/pending` once the user is verified with a complete profile and offers «Continuar con tu búsqueda «…»». Accepting runs it (the API saves it in the history) and opens `/search?q=...` with that same answer (in-memory cache `search-cache.ts`, so the history does not get a second entry); dismissing deletes it. It is never executed automatically.
- The in-memory cache also serves back/forward to a page already seen, so going back does not add history entries. A full reload searches again (and, for page 1, adds a history entry).
- The search text is in the web URL (that is what makes it bookmarkable); the API call itself is a POST, so the API never sees it in a URL.
- `ReportMatchButton` is shown on `EXACT`/`POSSIBLE` offers to signed-in users with a complete profile (not on unclassified offers or alternatives).

Feature code: `src/features/search` (containers: `search-container`, `home-search`, `pending-search-container`, `history-container`; presentational views next to them; `search-params.ts` is the URL contract).

### Search e2e data

`e2e/support/search-seed.ts` adds fictitious brands, a category, three products and three suppliers to the example catalog (through the catalog CLI), plus supplier contact channels (one unsafe value on purpose) and a failed sync of one source (a feed file that does not exist) by SQL/CLI. Each Playwright test searches from its own `X-Forwarded-For` address (`e2e/support/search.ts`), so the anonymous per-network cap is never shared between tests or runs.
