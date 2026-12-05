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

## Supplier panel (HU-040, HU-041) and integrations (HU-031, HU-032)

Area of `SUPPLIER` accounts (`AccountTypeGate`; the API answers 403 to other types). `SupplierProvider` (in `/supplier/layout.tsx`) loads `GET /me/supplier` once: the role and the subscription state decide which sections and buttons are offered, but every action is authorized again by the API (role per request, subscription per request, other suppliers' resources are 404).

| Route                                | Who       | Purpose                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------ | --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/supplier`                          | SUPPLIER  | No supplier yet: the request form / status / cancel (HU-038). With one: overview (company data, sources, members for OWNER, "Salir del proveedor"); only the subscription status while the subscription is not in force.                                                                                                                                                                                                 |
| `/supplier/integrations`             | all roles | Sources with plain-Spanish status, last sync and stop reasons. OWNER/MANAGER: connect Shopify (`*.myshopify.com`) and WooCommerce (https URL, read-only notice) and disconnect (confirmation with the "revoke it in your store" instructions). VIEWER: read-only. Without a subscription: status only, but OWNER/MANAGER still list and disconnect what holds credentials (`GET /suppliers/:id/integrations/connected`). |
| `/supplier/members`                  | OWNER     | List, change role, remove; the last-OWNER error is shown.                                                                                                                                                                                                                                                                                                                                                                |
| `/supplier/invitations`              | OWNER     | Invite with a role, resend, revoke, statuses (pending, accepted, rejected, revoked, expired).                                                                                                                                                                                                                                                                                                                            |
| `/supplier/subscription`             | all roles | State, the 14/3-day reminder policy and (OWNER) the registered periods with their payment reference.                                                                                                                                                                                                                                                                                                                     |
| `/accept-supplier-invitation?token=` | anyone    | Lookup, accept, reject; PROFESSIONAL and wrong-email accounts get their own message (7a).                                                                                                                                                                                                                                                                                                                                |

The OAuth callbacks of the API redirect to `/supplier/integrations?shopify=connected|error&code=…` and `?woocommerce=connected|error&code=…`. The banner uses only the **code** (its Spanish copy lives in `features/supplier/labels.ts`); text in the URL is never shown.

## Administration (HU-030, HU-039, HU-040, HU-031)

`PLATFORM_ADMIN` only. `PlatformGate` reads `GET /me/capabilities`; everyone else sees the generic not-found page and no "Administración" link (the API answers 404 to them, so nothing reveals the area). The role is granted with the server script (`grant-role --role PLATFORM_ADMIN`).

| Route                              | Purpose                                                                                                                                                                                                                                 |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/platform/supplier-requests`      | Queue (oldest first, filter by status) with every data sent; approve with an optional internal note, reject with a mandatory reason. Conflict-of-interest and same-RUT errors are shown.                                                |
| `/platform/suppliers`              | Suppliers with their subscription state.                                                                                                                                                                                                |
| `/platform/suppliers/[supplierId]` | Subscription periods (America/Santiago, register with payment reference; overlap and invalid-range errors), the custom Shopify app (client id + secret; the secret is write-only and never displayed), the supplier's sources.          |
| `/platform/sources`                | Sources registry and registration form (kind and https domain).                                                                                                                                                                         |
| `/platform/sources/[sourceId]`     | Status and reason, permission evidence (activate / renew a PUBLIC source), pause and resume with a mandatory reason, URL-list editor (PUBLIC), recent runs (status, attempts, counts, stop reason, `syncNotBefore`; never credentials). |

## Neutrality in the search (HU-042)

Each offer card shows `Origen del dato`: «Datos de la tienda del proveedor» or «Datos públicos del sitio», from the API field `dataOrigin` (`SUPPLIER_STORE` | `PUBLIC_SITE`). Nothing in the UI or the API tells which suppliers pay, are subscribed or are associates.

### Supplier and admin e2e data

`e2e/support/db.ts` creates approved suppliers, memberships, periods, private integrations (opaque credentials) and sync runs directly in `dentsupply_web_e2e` (the approval and period flows have their own tests); every test creates its own users, suppliers and sources with random suffixes, so tests are independent and parallel.

## Private lists (HU-016..HU-023)

Professional-only screens under `/lists` (see the root `README.md`, "Private lists screens"). Components live in `src/features/lists`: containers fetch and poll (`list-detail-container`, `version-container`, `lists-container`), the rest is presentational. Item edits autosave on blur with the item's `version`; a change made from another tab is reported, never overwritten. Open question left as a TODO: the copy for an item whose search outcome is `NOT_SEARCHABLE` (the spec does not define it), see `item-search-results.tsx`.

## Comparison and RFQ drafts (HU-043..HU-050)

Professional-only screens under `/lists/[listId]/comparisons` (code in `src/features/comparison`). A comparison is a new immutable run of a confirmed version whose search finished; approvals and variant choices (HU-046) live on the version screen because they need the full offer evidence.

| Route                                           | Purpose                                                                                     |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `/lists/[listId]/comparisons`                   | History, newest first: open or delete (with confirmation).                                  |
| `/lists/[listId]/comparisons/[runId]`           | Both strategies side by side, per-item offers, warnings. Shipping is never summed.          |
| `/lists/[listId]/comparisons/[runId]/selection` | Editable selection (HU-047): change offer per item, revert/reset, autosave with conflict.   |
| `/lists/[listId]/comparisons/[runId]/drafts`    | One RFQ draft per supplier (HU-048), editable with autosave; WhatsApp/email links (HU-049). |

Nothing is sent by the platform: links open only on click and the opens log says only that a channel was opened. The e2e specs (`e2e/comparison-*.spec.ts`) write the stored search results by SQL (`e2e/support/comparison.ts`) because the worker is not running.
