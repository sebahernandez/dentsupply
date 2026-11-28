import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { SitemapError, parseSitemap, sitemapText } from './sitemap.js';

const urlset = (...locs: string[]) =>
  `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${locs
    .map((l) => `<url><loc>${l}</loc><lastmod>2026-11-01</lastmod></url>`)
    .join('')}</urlset>`;
const index = (...locs: string[]) =>
  `<?xml version="1.0"?><sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${locs
    .map((l) => `<sitemap><loc>${l}</loc></sitemap>`)
    .join('')}</sitemapindex>`;

describe('parseSitemap', () => {
  it('lee un urlset', () => {
    expect(
      parseSitemap(urlset('https://t.cl/a', 'https://t.cl/b'), 100),
    ).toEqual({ kind: 'urlset', locs: ['https://t.cl/a', 'https://t.cl/b'] });
  });

  it('lee un sitemapindex', () => {
    expect(parseSitemap(index('https://t.cl/s1.xml'), 100)).toEqual({
      kind: 'index',
      locs: ['https://t.cl/s1.xml'],
    });
  });

  it('decodifica entidades, recorta espacios y no confunde loc de imágenes ni enlaces hreflang', () => {
    const xml = `<urlset xmlns:image="http://www.google.com/schemas/sitemap-image/1.1" xmlns:xhtml="http://www.w3.org/1999/xhtml">
      <url>
        <loc>
          https://t.cl/p?a=1&amp;b=2
        </loc>
        <image:image><image:loc>https://t.cl/img.jpg</image:loc></image:image>
        <xhtml:link rel="alternate" hreflang="en" href="https://t.cl/en"/>
      </url></urlset>`;
    expect(parseSitemap(xml, 100).locs).toEqual(['https://t.cl/p?a=1&b=2']);
  });

  it('respeta el límite de ubicaciones', () => {
    const xml = urlset(
      ...Array.from({ length: 50 }, (_, i) => `https://t.cl/${i}`),
    );
    expect(parseSitemap(xml, 10).locs).toHaveLength(10);
  });

  it('ignora un loc fuera de url/sitemap y las entradas vacías', () => {
    const xml = `<urlset><loc>https://t.cl/suelto</loc><url><loc></loc></url><url><loc>https://t.cl/ok</loc></url></urlset>`;
    expect(parseSitemap(xml, 10).locs).toEqual(['https://t.cl/ok']);
  });

  it.each([
    ['HTML de un desafío', '<html><body>Just a moment</body></html>'],
    ['texto', 'no es xml'],
    ['vacío', ''],
  ])('rechaza %s', (_n, body) => {
    expect(() => parseSitemap(body, 10)).toThrow(SitemapError);
  });

  it('no expande entidades externas ni se cuelga con un DOCTYPE hostil', () => {
    const xml = `<?xml version="1.0"?><!DOCTYPE urlset [<!ENTITY a "aaaaaaaa"><!ENTITY b "&a;&a;&a;&a;"><!ENTITY file SYSTEM "file:///etc/passwd">]><urlset><url><loc>https://t.cl/&b;&file;</loc></url></urlset>`;
    const { locs } = parseSitemap(xml, 10);
    expect(locs.join('')).not.toContain('root:');
    expect(locs.join('')).not.toContain('aaaaaaaa');
  });
});

describe('sitemapText (gzip)', () => {
  it('descomprime un gzip aunque la URL o el encabezado no lo digan', () => {
    const xml = urlset('https://t.cl/a');
    expect(sitemapText(gzipSync(Buffer.from(xml)), 1_000_000)).toBe(xml);
    expect(sitemapText(Buffer.from(xml), 1_000_000)).toBe(xml);
  });

  it('una bomba de compresión supera el límite y se rechaza sin agotar la memoria', () => {
    const bomb = gzipSync(Buffer.alloc(5_000_000, 0x61));
    expect(bomb.length).toBeLessThan(10_000);
    expect(() => sitemapText(bomb, 1_000_000)).toThrow(SitemapError);
    expect(() => sitemapText(Buffer.alloc(2_000_000), 1_000_000)).toThrow(
      SitemapError,
    );
  });

  it('un gzip corrupto es inválido', () => {
    const broken = Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0x01, 0x02]);
    expect(() => sitemapText(broken, 1000)).toThrowError(
      expect.objectContaining({ code: 'INVALID' }) as Error,
    );
  });
});
