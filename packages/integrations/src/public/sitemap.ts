import { gunzipSync } from 'node:zlib';
import { parseXml, elements, textOf, type HtmlNode } from './html.js';

export class SitemapError extends Error {
  constructor(readonly code: 'INVALID' | 'TOO_LARGE') {
    super(`sitemap ${code}`);
    this.name = 'SitemapError';
  }
}

export interface ParsedSitemap {
  /** `urlset` lists pages; `index` lists other sitemaps. */
  kind: 'urlset' | 'index';
  locs: string[];
}

const GZIP_MAGIC = [0x1f, 0x8b];

/**
 * The text of a sitemap body. A gzip stream is recognized by its magic bytes
 * (whatever the URL or `Content-Encoding` say) and inflated under a hard
 * output limit, so a compressed bomb cannot exhaust memory.
 */
export function sitemapText(body: Buffer, maxBytes: number): string {
  let bytes = body;
  if (body[0] === GZIP_MAGIC[0] && body[1] === GZIP_MAGIC[1]) {
    try {
      bytes = gunzipSync(body, { maxOutputLength: maxBytes });
    } catch (error) {
      if ((error as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE') {
        throw new SitemapError('TOO_LARGE');
      }
      throw new SitemapError('INVALID');
    }
  }
  if (bytes.length > maxBytes) throw new SitemapError('TOO_LARGE');
  return bytes.toString('utf8');
}

/**
 * Parses a sitemap (sitemaps.org): a `urlset` of `url/loc` or a
 * `sitemapindex` of `sitemap/loc`. Other namespaces (images, news, hreflang
 * links) are ignored: only `<loc>` inside a `<url>` or `<sitemap>` counts.
 * At most `limit` locations are returned.
 */
export function parseSitemap(xml: string, limit: number): ParsedSitemap {
  const root = parseXml(xml);
  let kind: ParsedSitemap['kind'] | null = null;
  const locs: string[] = [];
  for (const element of elements(root)) {
    const name = (element.name ?? '').toLowerCase();
    if (kind === null) {
      if (name === 'urlset') kind = 'urlset';
      else if (name === 'sitemapindex') kind = 'index';
      else if (name !== '') throw new SitemapError('INVALID');
      continue;
    }
    const parent = kind === 'urlset' ? 'url' : 'sitemap';
    if (name === parent) {
      const loc = (element.children ?? []).find(
        (c: HtmlNode) => c.type === 'tag' && c.name?.toLowerCase() === 'loc',
      );
      const text = loc ? textOf(loc) : '';
      if (text !== '') {
        locs.push(text);
        if (locs.length >= limit) break;
      }
    }
  }
  if (kind === null) throw new SitemapError('INVALID');
  return { kind, locs };
}
