import { promises as dnsPromises, type LookupAddress } from 'node:dns';
import { isIP, type LookupFunction } from 'node:net';
import { Agent, request as undiciRequest } from 'undici';
import { EgressError } from './errors.js';
import { isBlockedAddress } from './ip-guard.js';
import { HostRateLimiter } from './rate-limiter.js';

export const BOT_PRODUCT_TOKEN = 'DentSupplyBot';

/** `DentSupplyBot/1.0 (+https://example.com/bot)` */
export function buildBotUserAgent(webOrigin: string): string {
  return `${BOT_PRODUCT_TOKEN}/1.0 (+${webOrigin.replace(/\/+$/, '')}/bot)`;
}

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

export type Resolver = (hostname: string) => Promise<ResolvedAddress[]>;

export interface EgressClientConfig {
  userAgent: string;
  env?: NodeJS.ProcessEnv;
  resolver?: Resolver;
  connectTimeoutMs?: number;
  headersTimeoutMs?: number;
  bodyTimeoutMs?: number;
  maxResponseBytes?: number;
  maxRedirects?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

export interface EgressRequest {
  url: string;
  method?: 'GET' | 'HEAD' | 'POST';
  headers?: Record<string, string>;
  body?: string | Buffer;
  /** Overall deadline for the request including redirects. */
  timeoutMs?: number;
  maxBytes?: number;
  /** Minimum spacing between requests to the same host (every hop counts). */
  minIntervalMs?: number;
  /**
   * When true, a body larger than the cap is truncated at the cap instead of
   * raising RESPONSE_TOO_LARGE (used for robots.txt, where RFC 9309 allows it).
   */
  truncateAtMaxBytes?: boolean;
  /**
   * When true, a redirect to another host is refused (REDIRECT_BLOCKED)
   * BEFORE it is requested. Public-site indexing uses it so that a site can
   * never send the indexer to a host that is not the registered source.
   */
  sameHostRedirectsOnly?: boolean;
}

export interface EgressResponse {
  status: number;
  /** Lowercase header names; repeated headers are joined with ", ". */
  headers: Record<string, string>;
  body: Buffer;
  /** Final URL after redirects. */
  url: string;
  /** URLs followed through redirects, in order (empty when none). */
  redirects: string[];
  retryAfterMs: number | null;
  /** True when the body was cut at maxBytes (only with truncateAtMaxBytes). */
  truncated: boolean;
  text(): string;
}

export interface EgressClient {
  request(req: EgressRequest): Promise<EgressResponse>;
}

// ---------------------------------------------------------------------------
// Test-only allowlist
// ---------------------------------------------------------------------------

export interface TestAllowEntry {
  host: string;
  /** null means any port. */
  port: number | null;
}

/**
 * Parses `EGRESS_TEST_ALLOW_HOSTS`. Honored ONLY when `NODE_ENV === 'test'`
 * (strict equality); in every other environment it returns an empty list.
 */
export function parseTestAllowHosts(env: NodeJS.ProcessEnv): TestAllowEntry[] {
  if (env.NODE_ENV !== 'test') return [];
  const raw = env.EGRESS_TEST_ALLOW_HOSTS;
  if (!raw) return [];
  const entries: TestAllowEntry[] = [];
  for (const piece of raw.split(',')) {
    const item = piece.trim().toLowerCase();
    if (!item) continue;
    let host = item;
    let portText: string | null = null;
    if (item.startsWith('[')) {
      const end = item.indexOf(']');
      if (end === -1) continue;
      host = item.slice(1, end);
      const rest = item.slice(end + 1);
      if (rest.startsWith(':')) portText = rest.slice(1);
      else if (rest !== '') continue;
    } else if (item.split(':').length === 2) {
      const [h, p] = item.split(':');
      host = h ?? '';
      portText = p ?? '';
    }
    if (!host) continue;
    if (portText === null) {
      entries.push({ host, port: null });
      continue;
    }
    const port = Number(portText);
    if (!Number.isInteger(port) || port < 1 || port > 65535) continue;
    entries.push({ host, port });
  }
  return entries;
}

function effectivePort(url: URL): number {
  if (url.port) return Number(url.port);
  return url.protocol === 'http:' ? 80 : 443;
}

function bareHostname(url: URL): string {
  const h = url.hostname.toLowerCase();
  return h.startsWith('[') && h.endsWith(']') ? h.slice(1, -1) : h;
}

function isAllowlisted(url: URL, entries: readonly TestAllowEntry[]): boolean {
  const host = bareHostname(url);
  const port = effectivePort(url);
  return entries.some(
    (e) => e.host === host && (e.port === null || e.port === port),
  );
}

// ---------------------------------------------------------------------------
// DNS pinning
// ---------------------------------------------------------------------------

/**
 * Builds a `lookup` function that only ever answers with the pre-validated
 * addresses, so the socket connects to exactly what the guard approved and no
 * second DNS resolution can swap the IP (DNS rebinding).
 */
export function createPinnedLookup(
  addresses: readonly ResolvedAddress[],
): LookupFunction {
  return (_hostname, options, callback) => {
    const wanted =
      options.family === 4 || options.family === 6 ? options.family : null;
    const candidates =
      wanted === null
        ? addresses
        : addresses.filter((a) => a.family === wanted);
    const first = candidates[0];
    if (!first) {
      const err: NodeJS.ErrnoException = new Error(
        'no pinned address for requested family',
      );
      err.code = 'ENOTFOUND';
      callback(err, '', 0);
      return;
    }
    if (options.all) {
      const list: LookupAddress[] = candidates.map((a) => ({
        address: a.address,
        family: a.family,
      }));
      callback(null, list);
      return;
    }
    callback(null, first.address, first.family);
  };
}

const defaultResolver: Resolver = async (hostname) => {
  const results = await dnsPromises.lookup(hostname, { all: true });
  return results.map((r) => ({
    address: r.address,
    family: r.family === 6 ? 6 : 4,
  }));
};

// ---------------------------------------------------------------------------
// Client
// ---------------------------------------------------------------------------

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
/** Headers that survive a cross-host redirect; everything else may carry credentials. */
const CROSS_HOST_SAFE_HEADERS = new Set([
  'accept',
  'accept-language',
  'content-type',
]);
const STRIPPED_REQUEST_HEADERS = new Set([
  'user-agent',
  'host',
  'content-length',
  'connection',
]);
const DEFAULT_OVERALL_TIMEOUT_MS = 60_000;

function parseRetryAfter(
  value: string | undefined,
  now: number,
): number | null {
  if (value === undefined) return null;
  const trimmed = value.trim();
  if (/^\d+$/.test(trimmed)) return Number(trimmed) * 1000;
  const at = Date.parse(trimmed);
  if (Number.isNaN(at)) return null;
  return Math.max(0, at - now);
}

function parseHopUrl(
  raw: string,
  code: 'INVALID_URL' | 'REDIRECT_INVALID',
  base?: string,
): URL {
  try {
    return base === undefined ? new URL(raw) : new URL(raw, base);
  } catch (cause) {
    throw new EgressError(code, `invalid URL: ${raw}`, { cause });
  }
}

function transportError(err: unknown, timedOut: () => boolean): EgressError {
  if (err instanceof EgressError) return err;
  const code = (err as { code?: unknown } | null)?.code;
  if (
    timedOut() ||
    code === 'UND_ERR_HEADERS_TIMEOUT' ||
    code === 'UND_ERR_BODY_TIMEOUT' ||
    code === 'UND_ERR_CONNECT_TIMEOUT' ||
    code === 'ETIMEDOUT'
  ) {
    return new EgressError('TIMEOUT', 'request timed out', { cause: err });
  }
  const detail = err instanceof Error ? err.message : String(err);
  return new EgressError('NETWORK', `network failure: ${detail}`, {
    cause: err,
  });
}

export function createEgressClient(config: EgressClientConfig): EgressClient {
  const env = config.env ?? process.env;
  const resolver = config.resolver ?? defaultResolver;
  const connectTimeoutMs = config.connectTimeoutMs ?? 5000;
  const headersTimeoutMs = config.headersTimeoutMs ?? 15_000;
  const bodyTimeoutMs = config.bodyTimeoutMs ?? 30_000;
  const defaultMaxBytes = config.maxResponseBytes ?? 5 * 1024 * 1024;
  const maxRedirects = config.maxRedirects ?? 3;
  const now = config.now ?? Date.now;
  const limiter = new HostRateLimiter({ now, sleep: config.sleep });

  /** Full per-hop policy. Returns the addresses the connection must be pinned to. */
  async function validateHop(url: URL): Promise<ResolvedAddress[]> {
    const allowlisted = isAllowlisted(url, parseTestAllowHosts(env));

    if (url.username || url.password) {
      throw new EgressError(
        'URL_CREDENTIALS',
        'URLs with embedded credentials are not allowed',
      );
    }
    if (allowlisted) {
      if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        throw new EgressError(
          'NOT_HTTPS',
          `unsupported scheme ${url.protocol}`,
        );
      }
    } else {
      if (url.protocol !== 'https:') {
        throw new EgressError(
          'NOT_HTTPS',
          `only https is allowed, got ${url.protocol}`,
        );
      }
      if (url.port !== '' && url.port !== '443') {
        throw new EgressError(
          'PORT_NOT_ALLOWED',
          `port ${url.port} is not allowed`,
        );
      }
    }

    const host = bareHostname(url);
    const literalFamily = isIP(host);
    if (literalFamily !== 0) {
      if (!allowlisted) {
        const verdict = isBlockedAddress(host);
        if (verdict.blocked)
          throw new EgressError(
            'BLOCKED_ADDRESS',
            `${host}: ${verdict.reason}`,
          );
      }
      return [{ address: host, family: literalFamily === 6 ? 6 : 4 }];
    }

    let resolved: ResolvedAddress[];
    try {
      resolved = await resolver(host);
    } catch (cause) {
      throw new EgressError(
        'DNS_FAILURE',
        `DNS resolution failed for ${host}`,
        { cause },
      );
    }
    if (resolved.length === 0) {
      throw new EgressError(
        'DNS_FAILURE',
        `DNS returned no addresses for ${host}`,
      );
    }
    if (!allowlisted) {
      for (const entry of resolved) {
        const verdict = isBlockedAddress(entry.address);
        if (verdict.blocked) {
          throw new EgressError(
            'BLOCKED_ADDRESS',
            `${host} -> ${entry.address}: ${verdict.reason}`,
          );
        }
      }
    }
    return resolved;
  }

  interface HopResult {
    status: number;
    headers: Record<string, string>;
    body: Buffer;
    truncated: boolean;
  }

  async function dispatchHop(
    url: URL,
    pinned: ResolvedAddress[],
    method: string,
    headers: Record<string, string>,
    body: string | Buffer | undefined,
    signal: AbortSignal,
    maxBytes: number,
    truncate: boolean,
  ): Promise<HopResult> {
    const agent = new Agent({
      connect: {
        lookup: createPinnedLookup(pinned),
        timeout: connectTimeoutMs,
      },
      headersTimeout: headersTimeoutMs,
      bodyTimeout: bodyTimeoutMs,
      pipelining: 0,
    });
    try {
      const res = await undiciRequest(url, {
        dispatcher: agent,
        method,
        headers,
        body,
        signal,
      });
      // Destroying a body we stop reading emits an AbortError; it is expected, not a failure.
      res.body.on('error', () => undefined);
      const outHeaders: Record<string, string> = {};
      for (const [key, value] of Object.entries(res.headers)) {
        if (value === undefined) continue;
        outHeaders[key.toLowerCase()] = Array.isArray(value)
          ? value.join(', ')
          : value;
      }
      // Redirect bodies are never needed; skip reading them entirely.
      if (method === 'HEAD' || REDIRECT_STATUSES.has(res.statusCode)) {
        res.body.destroy();
        return {
          status: res.statusCode,
          headers: outHeaders,
          body: Buffer.alloc(0),
          truncated: false,
        };
      }
      const declared = Number(outHeaders['content-length']);
      if (!truncate && Number.isFinite(declared) && declared > maxBytes) {
        res.body.destroy();
        throw new EgressError(
          'RESPONSE_TOO_LARGE',
          `content-length ${declared} exceeds ${maxBytes} bytes`,
        );
      }
      const chunks: Buffer[] = [];
      let total = 0;
      let truncated = false;
      for await (const chunk of res.body) {
        const buf = Buffer.isBuffer(chunk)
          ? chunk
          : Buffer.from(chunk as Uint8Array);
        if (total + buf.length > maxBytes) {
          if (!truncate) {
            res.body.destroy();
            throw new EgressError(
              'RESPONSE_TOO_LARGE',
              `response body exceeds ${maxBytes} bytes`,
            );
          }
          chunks.push(buf.subarray(0, maxBytes - total));
          total = maxBytes;
          truncated = true;
          res.body.destroy();
          break;
        }
        chunks.push(buf);
        total += buf.length;
      }
      return {
        status: res.statusCode,
        headers: outHeaders,
        body: Buffer.concat(chunks),
        truncated,
      };
    } finally {
      await agent.destroy().catch(() => undefined);
    }
  }

  async function execute(req: EgressRequest): Promise<EgressResponse> {
    let method: string = req.method ?? 'GET';
    let body = req.body;
    const maxBytes = req.maxBytes ?? defaultMaxBytes;
    const truncate = req.truncateAtMaxBytes === true;

    let headers: Record<string, string> = {};
    for (const [key, value] of Object.entries(req.headers ?? {})) {
      const lower = key.toLowerCase();
      if (!STRIPPED_REQUEST_HEADERS.has(lower)) headers[lower] = value;
    }

    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, req.timeoutMs ?? DEFAULT_OVERALL_TIMEOUT_MS);

    let current = parseHopUrl(req.url, 'INVALID_URL');
    const initialHost = bareHostname(current);
    const redirects: string[] = [];

    try {
      for (;;) {
        const pinned = await validateHop(current);
        if (req.minIntervalMs !== undefined && req.minIntervalMs > 0) {
          await limiter.wait(current.host, req.minIntervalMs);
        }

        const hop = await dispatchHop(
          current,
          pinned,
          method,
          { ...headers, 'user-agent': config.userAgent },
          body,
          controller.signal,
          maxBytes,
          truncate,
        ).catch((err: unknown) => {
          throw transportError(err, () => timedOut);
        });

        if (REDIRECT_STATUSES.has(hop.status)) {
          const location = hop.headers.location;
          if (location === undefined || location === '') {
            throw new EgressError(
              'REDIRECT_INVALID',
              `redirect ${hop.status} without Location header`,
            );
          }
          if (redirects.length >= maxRedirects) {
            throw new EgressError(
              'TOO_MANY_REDIRECTS',
              `more than ${maxRedirects} redirects`,
            );
          }
          const next = parseHopUrl(location, 'REDIRECT_INVALID', current.href);
          if (req.sameHostRedirectsOnly && bareHostname(next) !== initialHost) {
            throw new EgressError(
              'REDIRECT_BLOCKED',
              'redirect to another host is not allowed',
            );
          }
          redirects.push(next.href);
          if (
            next.hostname !== current.hostname ||
            effectivePort(next) !== effectivePort(current)
          ) {
            headers = Object.fromEntries(
              Object.entries(headers).filter(([k]) =>
                CROSS_HOST_SAFE_HEADERS.has(k),
              ),
            );
          }
          const rewriteToGet =
            hop.status === 303
              ? method !== 'HEAD'
              : (hop.status === 301 || hop.status === 302) && method === 'POST';
          if (rewriteToGet) {
            method = 'GET';
            body = undefined;
            delete headers['content-type'];
          }
          current = next;
          continue;
        }

        return {
          status: hop.status,
          headers: hop.headers,
          body: hop.body,
          url: current.href,
          redirects,
          retryAfterMs: parseRetryAfter(hop.headers['retry-after'], now()),
          truncated: hop.truncated,
          text: () => hop.body.toString('utf8'),
        };
      }
    } catch (err) {
      throw transportError(err, () => timedOut);
    } finally {
      clearTimeout(timer);
    }
  }

  return { request: execute };
}
