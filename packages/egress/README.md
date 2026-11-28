# @dentsupply/egress

Shared SSRF-safe outbound HTTP client for every call to Shopify, WooCommerce and public
supplier sites, plus a robots.txt policy (decision HU-032).

## Policy applied to every hop (including redirects)

- `https` only, no userinfo, port 443 only.
- Hostname is canonicalized by WHATWG `URL` (decimal/octal/hex IPv4 forms become dotted).
- IP literals are validated directly; names are resolved once and **every** address must pass
  the guard (private, loopback, link-local/metadata, CGNAT, multicast, reserved, documentation
  ranges, and IPv6 forms embedding a blocked IPv4: mapped, NAT64, 6to4).
- The connection is pinned to the validated addresses (no second DNS lookup, so no rebinding).
- Redirects are followed manually (max 3) and each target goes through the full policy again.
- Timeouts (connect, headers, body, overall), response size cap, per-host rate limiting,
  fixed `DentSupplyBot` User-Agent.

## Dependencies

- `undici` 7.30.2: Node's global `fetch` cannot pin DNS. A per-hop `Agent` with a custom
  `connect.lookup` guarantees the socket connects to the IP that was validated, while TLS
  servername and `Host` stay the real hostname.
- `robots-parser` 3.0.1: mature, dependency-free robots.txt parser (RFC 9309 group matching).

## Public-site indexing helpers

- `sameHostRedirectsOnly` (per request): a redirect to another host is refused with
  `REDIRECT_BLOCKED` before it is requested.
- `parseRobotsRules(url, text)` / `ALLOW_ALL_ROBOTS`: per-URL decisions for the DentSupplyBot
  group, its Crawl-delay and the declared `Sitemap:` lines.

## Test-only escape hatch

`EGRESS_TEST_ALLOW_HOSTS` (`host:port,host`) is honored only when `NODE_ENV === 'test'`
(strict equality). Listed hosts skip the blocked-range check and may use plain http, so tests
can reach local mock servers. Everything else, redirect targets included, gets the full policy.

## robots.txt (RFC 9309)

2xx is parsed; any 4xx means "no robots" (allowed); 5xx, network errors and timeouts throw
`RobotsUnavailableError` so the caller retries later and does not crawl. Oversized files are
truncated at `maxBytes` before parsing. `Crawl-delay` is returned in milliseconds.
