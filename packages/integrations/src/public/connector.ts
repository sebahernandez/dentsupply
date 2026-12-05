import { gunzipSync } from 'node:zlib';
import type { PrismaClient } from '@dentsupply/db';
import {
  MappedFeed,
  PUBLIC_MIN_REQUEST_INTERVAL_MS,
  SyncError,
  normalizeSiteUrl,
  publicMapper,
  type ConnectorContext,
  type ConnectorMapper,
  type FeedReport,
  type FeedStop,
  type PublicOriginal,
  type PublicationFeed,
  type RawFeed,
  type RawFeedStream,
  type RawRecord,
  type SourceInfo,
  type SyncConnector,
} from '@dentsupply/catalog';
import {
  ALLOW_ALL_ROBOTS,
  EgressError,
  parseRobotsRules,
  type EgressClient,
  type EgressResponse,
  type RobotsRules,
} from '@dentsupply/egress';
import { detectAccessControl } from './access-control.js';
import {
  MAX_CONSECUTIVE_FAILURES,
  MAX_DISCOVERED_URLS,
  MAX_PAGES_PER_RUN,
  MAX_PAGE_BYTES,
  MAX_ROBOTS_BYTES,
  MAX_SITEMAP_BYTES,
  MAX_SITEMAP_DEPTH,
  MAX_SITEMAP_FILES,
  RECORDS_PER_BATCH,
  PUBLIC_REQUEST_TIMEOUT_MS,
} from './constants.js';
import { SitemapError, parseSitemap, sitemapText } from './sitemap.js';
import { extractStructuredData } from './structured-data.js';

export interface PublicLimits {
  /** Pages requested in one run (hard cap, default 5,000). */
  maxPages: number;
  /** URLs kept from the sitemaps of one run. */
  maxDiscoveredUrls: number;
}

export interface PublicConnectorDeps {
  prisma: PrismaClient;
  /**
   * The SSRF-safe client. It owns the fixed, honest User-Agent: this
   * connector cannot change it, and it never sends cookies or credentials.
   */
  egress: EgressClient;
  mapper?: ConnectorMapper;
  /** The instant a request is made (provenance). */
  now?: () => Date;
  limits?: Partial<PublicLimits>;
}

type Json = RawRecord['payload'];

const HTML_TYPE = /\b(text\/html|application\/xhtml\+xml)\b/i;
const GZIP = [0x1f, 0x8b];

type Kind = 'robots' | 'sitemap' | 'page';

/** Decodes a body with the charset of its Content-Type (UTF-8 by default). */
function decodeBody(body: Buffer, contentType: string | undefined): string {
  const charset = /charset=["']?([^;\s"']+)/i.exec(contentType ?? '')?.[1];
  try {
    return new TextDecoder(charset ?? 'utf-8').decode(body);
  } catch {
    return new TextDecoder('utf-8').decode(body);
  }
}

/** One run of the indexer over one public site. */
class PublicRun {
  complete = false;
  stop: FeedStop | null = null;
  readonly itemErrors: { code: string; ref?: string }[] = [];
  unreadable = 0;

  private readonly maxPages: number;
  private readonly maxDiscovered: number;
  private interval: number;
  private consecutiveFailures = 0;
  private sitemapFiles = 0;
  private rules: RobotsRules = ALLOW_ALL_ROBOTS;
  private readonly domain: string;

  private readonly counters = {
    discovered: 0,
    offDomain: 0,
    duplicates: 0,
    skippedRobots: 0,
    requested: 0,
    pagesRead: 0,
    noStructuredData: 0,
    malformedStructuredData: 0,
    productsExtracted: 0,
    sitemapsRead: 0,
  };
  private flags = {
    capReached: false,
    discoveryTruncated: false,
    usedUrlList: false,
  };

  constructor(
    private readonly deps: PublicConnectorDeps,
    private readonly source: SourceInfo,
    private readonly context: ConnectorContext,
  ) {
    if (!source.domain) throw new Error('A public source needs a domain');
    this.domain = source.domain;
    this.maxPages = deps.limits?.maxPages ?? MAX_PAGES_PER_RUN;
    this.maxDiscovered = deps.limits?.maxDiscoveredUrls ?? MAX_DISCOVERED_URLS;
    this.interval = Math.max(
      context.minRequestIntervalMs,
      PUBLIC_MIN_REQUEST_INTERVAL_MS,
    );
  }

  report(): FeedReport {
    return {
      itemErrors: this.itemErrors,
      unreadablePages: this.unreadable,
      stop: this.stop,
      details: { ...this.counters, ...this.flags },
    };
  }

  private error(code: string, ref?: string): void {
    this.itemErrors.push(ref ? { code, ref: ref.slice(0, 300) } : { code });
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  // ---- requests -------------------------------------------------------

  /**
   * One GET through the egress client. Returns the response, or null when
   * the request failed in a way that was recorded (the run goes on). Only
   * the fixed User-Agent is sent: no cookies, no credentials, no session.
   */
  private async get(url: string, kind: Kind): Promise<EgressResponse | null> {
    const label = kind.toUpperCase();
    try {
      const response = await this.deps.egress.request({
        url,
        method: 'GET',
        headers: {
          accept:
            kind === 'page'
              ? 'text/html,application/xhtml+xml'
              : kind === 'sitemap'
                ? 'application/xml,text/xml'
                : 'text/plain',
          'accept-encoding': 'identity',
        },
        timeoutMs: PUBLIC_REQUEST_TIMEOUT_MS,
        maxBytes:
          kind === 'page'
            ? MAX_PAGE_BYTES
            : kind === 'sitemap'
              ? MAX_SITEMAP_BYTES
              : MAX_ROBOTS_BYTES,
        minIntervalMs: this.interval,
        sameHostRedirectsOnly: true,
        ...(kind === 'robots' ? { truncateAtMaxBytes: true } : {}),
      });
      if (kind === 'page') this.counters.requested += 1;
      return response;
    } catch (error) {
      if (!(error instanceof EgressError)) throw error;
      // robots.txt unreachable or refused by the SSRF policy: nothing is
      // crawled; the executor classifies it (transient or permanent).
      if (kind === 'robots') throw error;
      if (kind === 'page') this.counters.requested += 1;
      if (error.transient) {
        this.error(
          `${label}_${error.code === 'TIMEOUT' ? 'TIMEOUT' : 'NETWORK'}`,
          url,
        );
        this.unreadable += 1;
        this.failed();
      } else if (error.code === 'RESPONSE_TOO_LARGE') {
        this.error(`${label}_TOO_LARGE`, url);
        if (kind === 'sitemap') this.unreadable += 1;
      } else {
        this.error(`${label}_EGRESS_${error.code}`, url);
        if (kind === 'sitemap') this.unreadable += 1;
      }
      return null;
    }
  }

  /** A request that failed on the network or with a 5xx. */
  private failed(): void {
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
      // The site is down or failing: retry later instead of hammering it.
      throw new SyncError('SITE_UNREACHABLE', 'TRANSIENT');
    }
  }

  private succeeded(): void {
    this.consecutiveFailures = 0;
  }

  /**
   * Stops the run on an access control. It records WHY and the site's
   * Retry-After, and never tries again within the run.
   */
  private stopFor(code: string, retryAfterMs: number | null): void {
    this.stop = { code, retryAfterMs };
  }

  // ---- robots.txt -----------------------------------------------------

  private async loadRobots(): Promise<void> {
    const robotsUrl = `https://${this.domain}/robots.txt`;
    const res = await this.get(robotsUrl, 'robots');
    if (!res) return;
    const text = decodeBody(res.body, res.headers['content-type']);
    const control = detectAccessControl({
      status: res.status,
      headers: res.headers,
      body: text.slice(0, 64 * 1024),
      hasProductData: true,
    });
    if (control) {
      this.stopFor(control.code, res.retryAfterMs);
      return;
    }
    if (res.status >= 200 && res.status < 300) {
      this.rules = parseRobotsRules(robotsUrl, text);
    } else if (res.status >= 400 && res.status < 500) {
      // No robots.txt (RFC 9309): everything is allowed, nothing is declared.
      this.rules = ALLOW_ALL_ROBOTS;
    } else {
      throw new SyncError('ROBOTS_UNAVAILABLE', 'TRANSIENT', {
        httpStatus: res.status,
        retryAfterMs: res.retryAfterMs,
      });
    }
    this.interval = Math.max(this.interval, this.rules.crawlDelayMs ?? 0);
  }

  // ---- discovery ------------------------------------------------------

  private addCandidate(
    raw: string,
    base: string | undefined,
    seen: Set<string>,
    out: string[],
  ): void {
    const url = normalizeSiteUrl(raw, this.domain, base);
    if (url === null) {
      this.counters.offDomain += 1;
      return;
    }
    if (seen.has(url)) {
      this.counters.duplicates += 1;
      return;
    }
    if (out.length >= this.maxDiscovered) {
      this.flags.discoveryTruncated = true;
      return;
    }
    seen.add(url);
    out.push(url);
  }

  private async readSitemap(
    url: string,
    depth: number,
    seen: Set<string>,
    out: string[],
    visited: Set<string>,
  ): Promise<void> {
    if (this.stop) return;
    if (visited.has(url)) return;
    visited.add(url);
    if (this.sitemapFiles >= MAX_SITEMAP_FILES) {
      this.error('SITEMAP_LIMIT');
      this.unreadable += 1;
      this.flags.discoveryTruncated = true;
      return;
    }
    if (!this.rules.isAllowed(url)) {
      // A sitemap robots.txt disallows is not read, and what it lists is not
      // known: the discovery is incomplete.
      this.counters.skippedRobots += 1;
      this.error('SITEMAP_ROBOTS_DISALLOWED');
      this.unreadable += 1;
      return;
    }
    this.sitemapFiles += 1;
    const res = await this.get(url, 'sitemap');
    if (!res) return;
    const text = (() => {
      try {
        return sitemapText(res.body, MAX_SITEMAP_BYTES);
      } catch (error) {
        if (error instanceof SitemapError) {
          this.error(`SITEMAP_${error.code}`);
          this.unreadable += 1;
          return null;
        }
        throw error;
      }
    })();
    const control = detectAccessControl({
      status: res.status,
      headers: res.headers,
      body: (text ?? '').slice(0, 64 * 1024),
      hasProductData: true,
    });
    if (control) {
      this.stopFor(control.code, res.retryAfterMs);
      return;
    }
    if (res.status !== 200) {
      this.error(`SITEMAP_HTTP_${res.status}`);
      this.unreadable += 1;
      if (res.status >= 500 || res.status === 408) this.failed();
      return;
    }
    this.succeeded();
    if (text === null) return;
    let parsed;
    try {
      parsed = parseSitemap(text, this.maxDiscovered + 1);
    } catch (error) {
      if (error instanceof SitemapError) {
        this.error('SITEMAP_INVALID');
        this.unreadable += 1;
        return;
      }
      throw error;
    }
    this.counters.sitemapsRead += 1;
    if (parsed.kind === 'urlset') {
      for (const loc of parsed.locs) this.addCandidate(loc, url, seen, out);
      return;
    }
    if (depth >= MAX_SITEMAP_DEPTH) {
      this.error('SITEMAP_LIMIT');
      this.unreadable += 1;
      return;
    }
    for (const loc of parsed.locs) {
      const child = normalizeSiteUrl(loc, this.domain, url);
      if (child === null) {
        // A child sitemap on another host is never requested.
        this.counters.offDomain += 1;
        this.error('SITEMAP_OFF_DOMAIN');
        this.unreadable += 1;
        continue;
      }
      await this.readSitemap(child, depth + 1, seen, out, visited);
      if (this.stop) return;
    }
  }

  /** The URLs of the run: the staff's list, or else the declared sitemaps. */
  private async discover(): Promise<string[]> {
    const seen = new Set<string>();
    const out: string[] = [];
    const listed = await this.deps.prisma.sourcePublicUrl.findMany({
      where: { sourceId: this.source.id },
      orderBy: [{ position: 'asc' }, { id: 'asc' }],
      select: { url: true },
    });
    if (listed.length > 0) {
      this.flags.usedUrlList = true;
      for (const { url } of listed)
        this.addCandidate(url, undefined, seen, out);
      return out;
    }
    if (this.rules.sitemaps.length === 0) {
      // Nothing to discover from: an empty site is not "everything missing".
      throw new SyncError('NO_DISCOVERY_SOURCE', 'PERMANENT', {
        reason: 'OTHER',
      });
    }
    const visited = new Set<string>();
    for (const declared of this.rules.sitemaps) {
      const sitemap = normalizeSiteUrl(declared, this.domain);
      if (sitemap === null) {
        this.counters.offDomain += 1;
        this.error('SITEMAP_OFF_DOMAIN');
        this.unreadable += 1;
        continue;
      }
      await this.readSitemap(sitemap, 1, seen, out, visited);
      if (this.stop) break;
    }
    return out;
  }

  // ---- pages ----------------------------------------------------------

  private async readPage(
    url: string,
    seenPages: Set<string>,
  ): Promise<RawRecord[]> {
    const res = await this.get(url, 'page');
    if (!res) return [];
    const fetchedAt = this.now();
    const text = decodeBody(
      res.body[0] === GZIP[0] && res.body[1] === GZIP[1]
        ? this.inflate(res.body)
        : res.body,
      res.headers['content-type'],
    );
    // Status, header and strong challenge markers: any response, product
    // data or not, can be a gate.
    const first = detectAccessControl({
      status: res.status,
      headers: res.headers,
      body: text,
      hasProductData: true,
    });
    if (first) {
      this.stopFor(first.code, res.retryAfterMs);
      return [];
    }
    if (res.status !== 200) {
      this.error(`PAGE_HTTP_${res.status}`, url);
      if (res.status >= 500 || res.status === 408) {
        this.unreadable += 1;
        this.failed();
      } else {
        this.succeeded();
      }
      return [];
    }
    this.succeeded();
    if (!HTML_TYPE.test(res.headers['content-type'] ?? '')) {
      this.error('PAGE_NOT_HTML', url);
      return [];
    }
    this.counters.pagesRead += 1;

    const extraction = extractStructuredData(text);
    this.counters.malformedStructuredData += extraction.malformedBlocks;
    if (extraction.products.length === 0) {
      // A page without Product data is no product: only the weak (captcha)
      // markers can still say it is a gate.
      const weak = detectAccessControl({
        status: res.status,
        headers: res.headers,
        body: text,
        hasProductData: false,
      });
      if (weak) {
        this.stopFor(weak.code, res.retryAfterMs);
        return [];
      }
      this.counters.noStructuredData += 1;
      return [];
    }
    if (extraction.productLimitReached) this.error('PAGE_PRODUCT_LIMIT', url);

    // The exact page that was read (after redirects within the site).
    const pageUrl = normalizeSiteUrl(res.url, this.domain) ?? url;
    if (seenPages.has(pageUrl)) {
      this.counters.duplicates += 1;
      return [];
    }
    seenPages.add(pageUrl);
    const canonicalUrl = extraction.canonicalHref
      ? normalizeSiteUrl(extraction.canonicalHref, this.domain, pageUrl)
      : null;
    this.counters.productsExtracted += extraction.products.length;
    return extraction.products.map((product): RawRecord => {
      const original: PublicOriginal = {
        source: product.source,
        pageUrl,
        canonicalUrl,
        variantKey: product.variantKey,
        product: product.product,
        group: product.group,
      };
      return {
        payload: original as unknown as Json,
        endpoint: pageUrl,
        apiVersion: null,
        fetchedAt,
      };
    });
  }

  private inflate(body: Buffer): Buffer {
    try {
      return gunzipSync(body, { maxOutputLength: MAX_PAGE_BYTES });
    } catch {
      return body;
    }
  }

  // ---- the run --------------------------------------------------------

  async *batches(): AsyncGenerator<RawRecord[]> {
    await this.loadRobots();
    if (this.stop) return;

    const candidates = await this.discover();
    this.counters.discovered = candidates.length;
    // An access control while reading a sitemap ends the run: no page is
    // requested after it.
    if (this.stop) return;
    if (candidates.length === 0) {
      this.error('EMPTY_DISCOVERY');
      return;
    }

    const seenPages = new Set<string>();
    let buffer: RawRecord[] = [];
    for (const url of candidates) {
      if (this.stop) break;
      if (!this.rules.isAllowed(url)) {
        // robots.txt does not allow it for DentSupplyBot: never requested.
        this.counters.skippedRobots += 1;
        continue;
      }
      if (this.counters.requested >= this.maxPages) {
        this.flags.capReached = true;
        break;
      }
      buffer.push(...(await this.readPage(url, seenPages)));
      if (buffer.length >= RECORDS_PER_BATCH) {
        yield buffer;
        buffer = [];
      }
    }
    if (buffer.length > 0) yield buffer;

    // Only a run that read everything it discovered may declare anything
    // missing: any stop, cap, unreadable file or unreadable page forbids it.
    this.complete =
      this.stop === null &&
      !this.flags.capReached &&
      !this.flags.discoveryTruncated &&
      this.unreadable === 0;
  }
}

class PublicRawFeed implements RawFeed {
  constructor(
    private readonly deps: PublicConnectorDeps,
    private readonly context: ConnectorContext,
  ) {}

  open(source: SourceInfo): Promise<RawFeedStream> {
    const run = new PublicRun(this.deps, source, this.context);
    return Promise.resolve({
      get complete() {
        return run.complete;
      },
      batches: () => run.batches(),
      report: () => run.report(),
    });
  }
}

/**
 * The PUBLIC connector the executor calls (HU-033): it indexes a public site
 * from the structured data of its pages, only for an ACTIVE source (the
 * executor's gate decides) and through the SSRF-safe egress client.
 *
 *  - discovery: the staff's URL list, else the sitemaps robots.txt declares;
 *    exact host of the source only; at most 5,000 pages per run;
 *  - robots.txt is checked for EVERY URL (pages and sitemaps) and its
 *    Crawl-delay is honoured; at most 1 request per second otherwise;
 *  - 401, 403, 429 or an anti-bot challenge STOP the run (PARTIAL, nothing
 *    missing, Retry-After recorded); a challenge is never solved or bypassed;
 *  - only schema.org Product/Offer structured data is read (JSON-LD,
 *    microdata): no HTML scraping, no JavaScript, no AI.
 */
export class PublicConnector implements SyncConnector {
  private readonly mapper: ConnectorMapper;

  constructor(private readonly deps: PublicConnectorDeps) {
    this.mapper = deps.mapper ?? publicMapper;
  }

  createFeed(_source: SourceInfo, context: ConnectorContext): PublicationFeed {
    return new MappedFeed(new PublicRawFeed(this.deps, context), this.mapper);
  }
}
