/**
 * Detection of access controls (HU-033). When a site answers with one, the
 * indexer stops: it never solves a challenge, never logs in, never retries.
 *
 * The detector is CONSERVATIVE on purpose: it prefers stopping a run that
 * could have continued over reading content a site is hiding behind a gate.
 * It cannot see what it has no marker for (see the README, "Limits").
 */

export interface AccessControlFinding {
  /** Stored in the run: `ACCESS_HTTP_401|403|429` or `ACCESS_CHALLENGE`. */
  code: string;
  /** Why it matched (a marker name, never page content). */
  reason: string;
}

export interface ResponseView {
  status: number;
  /** Lowercase header names. */
  headers: Record<string, string>;
  /** Text of the body ('' when it is not text). */
  body: string;
  /**
   * The page carries schema.org Product data, so it is a product page and not
   * a gate: only the STRONG markers can still reject it.
   */
  hasProductData?: boolean;
}

/** Status codes that are an access control by themselves. */
export const ACCESS_STATUSES: readonly number[] = [401, 403, 429];

/**
 * Markers that only a challenge page carries. Cloudflare's passive
 * `/cdn-cgi/challenge-platform/scripts/jsd/` script is injected into NORMAL
 * pages, so it is not one; its interactive challenge loads `orchestrate`.
 */
const STRONG_MARKERS: readonly { name: string; pattern: RegExp }[] = [
  { name: 'cloudflare-challenge-options', pattern: /_cf_chl_opt/i },
  {
    name: 'cloudflare-challenge-platform',
    pattern: /\/cdn-cgi\/challenge-platform\/h\/[a-z]\/orchestrate/i,
  },
  { name: 'cloudflare-challenge-widget', pattern: /cf-chl-/i },
  {
    name: 'cloudflare-browser-verification',
    pattern: /cf-browser-verification/i,
  },
  { name: 'challenge-form', pattern: /id=["']challenge-form["']/i },
  { name: 'challenge-running', pattern: /id=["']challenge-running["']/i },
  { name: 'perimeterx-captcha', pattern: /px-captcha/i },
  { name: 'datadome-captcha', pattern: /captcha-delivery\.com/i },
  { name: 'imperva-challenge', pattern: /_Incapsula_Resource/i },
];

/**
 * Markers that a page which is NOT a product page shows when it asks a human
 * to prove they are one. A real shop page may load a captcha widget for its
 * newsletter or login, so these only count when the page has no product data.
 */
const WEAK_MARKERS: readonly {
  name: string;
  pattern: RegExp;
  /** Counts only on a short page: a gate is small, a shop page is not. */
  onlyShortPages: boolean;
}[] = [
  {
    name: 'captcha-form',
    pattern: /<form\b[^>]*captcha/i,
    onlyShortPages: true,
  },
  {
    name: 'captcha-input',
    pattern: /<input\b[^>]*captcha/i,
    onlyShortPages: true,
  },
  {
    name: 'captcha-widget',
    pattern: /class=["'][^"']*\b(g-recaptcha|h-captcha|cf-turnstile)\b/i,
    onlyShortPages: true,
  },
  {
    name: 'turnstile-script',
    pattern: /challenges\.cloudflare\.com\/turnstile/i,
    onlyShortPages: true,
  },
  {
    name: 'recaptcha-script',
    pattern: /google\.com\/recaptcha\/api\.js/i,
    onlyShortPages: true,
  },
  {
    name: 'hcaptcha-script',
    pattern: /hcaptcha\.com\/1\/api\.js/i,
    onlyShortPages: true,
  },
  {
    name: 'challenge-title',
    pattern:
      /<title[^>]*>\s*(just a moment|attention required|verifying you are human|checking your browser|please wait while we verify|are you a robot|pardon our interruption|access denied|request unsuccessful)/i,
    onlyShortPages: false,
  },
];

/** A page with less visible text than this can be a gate (a captcha page). */
export const SHORT_PAGE_CHARS = 1500;

/** Visible text length of an HTML page, tags, scripts and styles removed. */
export function visibleTextLength(html: string): number {
  return html
    .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim().length;
}

/**
 * Whether a response is an access control. Order: the status codes, the
 * Cloudflare `cf-mitigated` header, the strong body markers (any status), and
 * finally the weak markers on pages without product data.
 */
export function detectAccessControl(
  response: ResponseView,
): AccessControlFinding | null {
  if (ACCESS_STATUSES.includes(response.status)) {
    return {
      code: `ACCESS_HTTP_${response.status}`,
      reason: `status ${response.status}`,
    };
  }
  if ((response.headers['cf-mitigated'] ?? '').toLowerCase() === 'challenge') {
    return { code: 'ACCESS_CHALLENGE', reason: 'cf-mitigated header' };
  }
  for (const marker of STRONG_MARKERS) {
    if (marker.pattern.test(response.body)) {
      return { code: 'ACCESS_CHALLENGE', reason: marker.name };
    }
  }
  if (response.hasProductData !== true) {
    const short = visibleTextLength(response.body) < SHORT_PAGE_CHARS;
    for (const marker of WEAK_MARKERS) {
      if (
        (short || !marker.onlyShortPages) &&
        marker.pattern.test(response.body)
      ) {
        return { code: 'ACCESS_CHALLENGE', reason: marker.name };
      }
    }
  }
  return null;
}
