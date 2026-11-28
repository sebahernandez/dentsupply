# Public-site indexing (HU-033)

`PublicConnector` indexes a PUBLIC source from the schema.org structured data of its pages. The
executor's gate decides whether it runs at all (source ACTIVE, evidence under 90 days, robots.txt
still allowing the product paths, one run per 24 hours, no pending Retry-After); for any other
state no request is made to the site.

## What it does

- Every request goes through `@dentsupply/egress`: https only, private/loopback/link-local
  addresses refused, DNS pinned, redirects re-validated, fixed `DentSupplyBot/1.0 (+<WEB_ORIGIN>/bot)`
  User-Agent. No cookies, no credentials, no login, no form, no JavaScript, no proxy, no rotation.
- robots.txt is read once per run and checked for **every** URL (pages and sitemaps) for the
  DentSupplyBot group. A disallowed URL is counted (`skippedRobots`) and never requested. The
  Crawl-delay is honoured; the floor is 1 request per second.
- Discovery: the staff's URL list for the source if it has one (`PUT /platform/sources/:id/urls`),
  otherwise the `Sitemap:` lines of robots.txt (sitemap index, urlset, gzip recognised by its
  magic bytes). A site with neither fails the run (`NO_DISCOVERY_SOURCE`, not retried).
- Same site only: the **exact host** of the source. Subdomains (including `www.`), other hosts,
  `http`, ports and userinfo are ignored and counted (`offDomain`). A redirect to another host is
  refused before it is requested.
- Hard limits: 5,000 pages requested per run, 50,000 URLs kept from sitemaps, 50 sitemap files,
  10 MB per sitemap (compressed and inflated), 2 MB per page, 100 products per page.
- Extraction: JSON-LD (`@graph`, arrays, several scripts, `mainEntity`, `ProductGroup.hasVariant`,
  `AggregateOffer`, `@id` references inside the document) and, only when a page has no JSON-LD
  product, microdata. Malformed JSON-LD blocks are skipped. A page without Product data creates
  nothing. Nothing is read from visible HTML.
- The stored original is the Product node (with its group and where it came from) before any
  mapping, with `endpoint` = the page URL, `fetchedAt` = the request time, `apiVersion` = null and
  mapper `public@1`.

## Access controls

401, 403, 429, a `cf-mitigated: challenge` header, or a challenge/CAPTCHA page **stop the run at
once**: it ends PARTIAL with `stopReason`, nothing is declared missing, the site's Retry-After
(capped at 7 days) is stored in `sources.syncNotBefore`, and the page is never retried, solved or
bypassed. Two runs in a row stopped this way pause the source and email the staff; any other run
in between breaks the streak.

### Heuristics and limits

Strong markers (any status, even on a page with product data): `_cf_chl_opt`, Cloudflare
`orchestrate` challenge script, `cf-chl-*`, `challenge-form`, `cf-browser-verification`,
PerimeterX `px-captcha`, DataDome `captcha-delivery.com`, Imperva `_Incapsula_Resource`.
Weak markers (only on a 200 page with **no** product data): a form/input/widget with "captcha",
reCAPTCHA/hCaptcha/Turnstile scripts (only when the page has under 1,500 visible characters), and
challenge titles ("Just a moment", "Attention Required", "Access denied"...). Cloudflare's passive
`/cdn-cgi/challenge-platform/scripts/jsd/` script is on normal pages and is **not** a marker.

The detector is conservative but not complete: a gate that has no marker (a JavaScript-only check,
a decoy page with plausible content, a soft block that serves empty pages with 200) is not
recognised; empty pages simply yield no publications. A false positive stops the run (safe side).

## Completeness

A run may mark publications MISSING_AT_SOURCE only if it completed: no access-control stop, every
sitemap read, no cap or truncation, no unreadable page, no item error, and a non-empty discovery.
Item errors (`PAGE_HTTP_404`, `PAGE_NOT_HTML`, `PAGE_TOO_LARGE`...) therefore also keep a run from
declaring anything missing (HU-036). A site with more than 5,000 pages is always PARTIAL.
