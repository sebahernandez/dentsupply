import robotsParserModule from 'robots-parser';
import { BOT_PRODUCT_TOKEN, type EgressClient } from './client.js';
import { EgressError } from './errors.js';

// robots-parser ships CommonJS typings whose default export is typed as a namespace
// under NodeNext; at runtime the default import IS the parser function.
const robotsParser =
  robotsParserModule as unknown as typeof robotsParserModule.default;

export interface RobotsDecision {
  allowed: boolean;
  crawlDelayMs: number | null;
  reason: 'ALLOWED' | 'NO_ROBOTS' | 'DISALLOWED';
  blockedPaths: string[];
}

export interface RobotsPolicy {
  check(input: {
    domain: string;
    productPaths: string[];
  }): Promise<RobotsDecision>;
}

/** robots.txt could not be obtained reliably (RFC 9309: 5xx/network => do not crawl, retry later). */
export class RobotsUnavailableError extends Error {
  readonly transient: boolean;
  readonly status?: number;

  constructor(
    message: string,
    options: { status?: number; transient?: boolean; cause?: unknown } = {},
  ) {
    super(
      message,
      options.cause === undefined ? undefined : { cause: options.cause },
    );
    this.name = 'RobotsUnavailableError';
    this.transient = options.transient ?? true;
    if (options.status !== undefined) this.status = options.status;
  }
}

export interface HttpRobotsPolicyOptions {
  userAgentToken?: string;
  maxBytes?: number;
  minIntervalMs?: number;
}

/** RFC 9309 robots.txt policy backed by the SSRF-safe egress client. */
export class HttpRobotsPolicy implements RobotsPolicy {
  private readonly token: string;
  private readonly maxBytes: number;
  private readonly minIntervalMs: number | undefined;

  constructor(
    private readonly client: EgressClient,
    opts: HttpRobotsPolicyOptions = {},
  ) {
    this.token = opts.userAgentToken ?? BOT_PRODUCT_TOKEN;
    this.maxBytes = opts.maxBytes ?? 512 * 1024;
    this.minIntervalMs = opts.minIntervalMs;
  }

  async check(input: {
    domain: string;
    productPaths: string[];
  }): Promise<RobotsDecision> {
    const robotsUrl = `https://${input.domain}/robots.txt`;

    let response;
    try {
      response = await this.client.request({
        url: robotsUrl,
        method: 'GET',
        maxBytes: this.maxBytes,
        truncateAtMaxBytes: true,
        ...(this.minIntervalMs === undefined
          ? {}
          : { minIntervalMs: this.minIntervalMs }),
      });
    } catch (err) {
      // Policy violations (blocked address, non-https...) are not "robots unavailable": surface them as-is.
      if (err instanceof EgressError && !err.transient) throw err;
      throw new RobotsUnavailableError(
        `robots.txt fetch failed for ${input.domain}`,
        { cause: err },
      );
    }

    if (response.status >= 400 && response.status < 500) {
      return {
        allowed: true,
        crawlDelayMs: null,
        reason: 'NO_ROBOTS',
        blockedPaths: [],
      };
    }
    if (response.status < 200 || response.status >= 300) {
      throw new RobotsUnavailableError(
        `robots.txt for ${input.domain} returned HTTP ${response.status}`,
        {
          status: response.status,
        },
      );
    }

    const parser = robotsParser(robotsUrl, response.text());
    const origin = new URL(robotsUrl).origin;
    const blockedPaths: string[] = [];
    for (const path of input.productPaths) {
      const normalized = path.startsWith('/') ? path : `/${path}`;
      if (parser.isAllowed(`${origin}${normalized}`, this.token) === false)
        blockedPaths.push(path);
    }
    const delaySeconds = parser.getCrawlDelay(this.token);
    const crawlDelayMs =
      delaySeconds !== undefined &&
      Number.isFinite(delaySeconds) &&
      delaySeconds >= 0
        ? Math.round(delaySeconds * 1000)
        : null;

    return {
      allowed: blockedPaths.length === 0,
      crawlDelayMs,
      reason: blockedPaths.length === 0 ? 'ALLOWED' : 'DISALLOWED',
      blockedPaths,
    };
  }
}

/**
 * A parsed robots.txt for one origin, queried per URL (HU-033). `isAllowed`
 * answers for the DentSupply user agent only.
 */
export interface RobotsRules {
  isAllowed(url: string): boolean;
  /** Crawl-delay of the DentSupply group, in ms; null when it declares none. */
  crawlDelayMs: number | null;
  /** Absolute URLs of the `Sitemap:` lines, in file order. */
  sitemaps: string[];
}

/** What a site without a robots.txt allows: everything, no delay, no sitemap. */
export const ALLOW_ALL_ROBOTS: RobotsRules = {
  isAllowed: () => true,
  crawlDelayMs: null,
  sitemaps: [],
};

/**
 * Parses the text of a robots.txt (RFC 9309 group matching by the
 * `DentSupplyBot` token). A URL of another origin is never allowed: the file
 * says nothing about it.
 */
export function parseRobotsRules(
  robotsUrl: string,
  text: string,
  token: string = BOT_PRODUCT_TOKEN,
): RobotsRules {
  const parser = robotsParser(robotsUrl, text);
  const delaySeconds = parser.getCrawlDelay(token);
  return {
    isAllowed: (url) => parser.isAllowed(url, token) === true,
    crawlDelayMs:
      delaySeconds !== undefined &&
      Number.isFinite(delaySeconds) &&
      delaySeconds >= 0
        ? Math.round(delaySeconds * 1000)
        : null,
    sitemaps: parser.getSitemaps(),
  };
}
