import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import { DAY_MS } from '../support/clock.js';
import {
  PRIVATE_SITE_HOST,
  PUBLIC_HOST,
  basicSite,
  gzipped,
  html,
  jsonLd,
  productNode,
  productPage,
  robotsTxt,
  sitemapIndexXml,
  site,
  startMockWorld,
  text,
  urlsetXml,
  xml,
  type MockPublicSite,
  type TestEgress,
} from '../support/mock-public-site.js';
import {
  createPublicRig,
  createPublicSource,
  summaryOf,
  type PublicRig,
} from '../support/public-indexing.js';
import { platformAdmin } from '../support/suppliers.js';

let t: TestApp;
let mock: MockPublicSite;
let egress: TestEgress;
let rig: PublicRig;

beforeAll(async () => {
  ({ mock, egress } = await startMockWorld());
  t = await createTestApp();
  rig = createPublicRig(t, egress);
});
afterAll(async () => {
  await t.close();
  await mock.stop();
});
beforeEach(async () => {
  await resetDatabase(t.prisma);
  t.mailer.clear();
  t.clock.reset();
  mock.reset();
  egress.reset();
});

const advanceDay = () => t.clock.advance(DAY_MS + 60_000);
const page = (n: number) =>
  productPage({ name: `Producto ${n}`, sku: `SKU-${n}`, price: '1000' });
const publications = (sourceId: string) =>
  t.prisma.publication.findMany({
    where: { sourceId },
    orderBy: { externalId: 'asc' },
  });
const detailsOf = async (runId: string) =>
  (await t.prisma.syncRun.findUniqueOrThrow({ where: { id: runId } })).details;

describe('HU-033 Indexación pública: descubrimiento acotado', () => {
  it('Descubrimiento acotado: un índice de sitemaps con hijos urlset, uno comprimido con gzip, descubre todos los productos', async () => {
    mock.route(
      '/robots.txt',
      robotsTxt(
        'User-agent: *',
        'Allow: /',
        `Sitemap: ${site('/sitemap_index.xml')}`,
      ),
    );
    mock.route(
      '/sitemap_index.xml',
      xml(
        sitemapIndexXml([site('/s1.xml.gz'), site('/s2.xml'), site('/s3.xml')]),
      ),
    );
    // gzip by extension, gzip declared by Content-Encoding, and plain.
    mock.route('/s1.xml.gz', gzipped(urlsetXml([site('/p/1'), site('/p/2')])));
    mock.route(
      '/s2.xml',
      gzipped(urlsetXml([site('/p/3')]), {
        'content-encoding': 'gzip',
        'content-type': 'application/xml',
      }),
    );
    mock.route('/s3.xml', xml(urlsetXml([site('/p/4')])));
    for (const n of [1, 2, 3, 4]) mock.route(`/p/${n}`, page(n));
    const { sourceId } = await createPublicSource(t);
    const summary = summaryOf(await rig.run(sourceId));
    expect(summary).toMatchObject({ status: 'COMPLETED', complete: true });
    expect(summary.counts.created).toBe(4);
    expect(await detailsOf(summary.runId)).toMatchObject({
      sitemapsRead: 4,
      discovered: 4,
      capReached: false,
    });
  });

  it('Descubrimiento acotado: un sitemap urlset simple y varios Sitemap en robots.txt', async () => {
    mock.route(
      '/robots.txt',
      robotsTxt(
        'User-agent: *',
        `Sitemap: ${site('/a.xml')}`,
        `Sitemap: ${site('/b.xml')}`,
      ),
    );
    mock.route('/a.xml', xml(urlsetXml([site('/p/1')])));
    mock.route('/b.xml', xml(urlsetXml([site('/p/2'), site('/p/1')])));
    mock.route('/p/1', page(1)).route('/p/2', page(2));
    const { sourceId } = await createPublicSource(t);
    const summary = summaryOf(await rig.run(sourceId));
    expect(summary.counts.created).toBe(2);
    // The URL listed twice is requested once.
    expect(mock.hits('/p/1')).toBe(1);
  });

  it('Descubrimiento acotado: una URL de otro dominio, un subdominio o http se ignoran y nunca se solicitan', async () => {
    mock.route(
      '/robots.txt',
      robotsTxt('User-agent: *', `Sitemap: ${site('/sitemap.xml')}`),
    );
    mock.route(
      '/sitemap.xml',
      xml(
        urlsetXml([
          site('/p/1'),
          'https://otro-sitio.test/p/9',
          `https://www.${PUBLIC_HOST}/p/8`,
          `https://blog.${PUBLIC_HOST}/p/7`,
          `http://${PUBLIC_HOST}/p/6`,
          `https://${PUBLIC_HOST}:8443/p/5`,
          `https://user:pw@${PUBLIC_HOST}/p/4`,
        ]),
      ),
    );
    mock.route('/p/1', page(1));
    const { sourceId } = await createPublicSource(t);
    const summary = summaryOf(await rig.run(sourceId));
    expect(summary.counts.created).toBe(1);
    expect(egress.hostsCalled()).toEqual([PUBLIC_HOST]);
    expect(mock.paths().sort()).toEqual([
      '/p/1',
      '/robots.txt',
      '/robots.txt',
      '/sitemap.xml',
    ]);
    expect(await detailsOf(summary.runId)).toMatchObject({
      discovered: 1,
      offDomain: 6,
    });
  });

  it('Descubrimiento acotado: un sitemap hijo en otro dominio no se solicita y la ejecución queda PARTIAL', async () => {
    mock.route(
      '/robots.txt',
      robotsTxt('User-agent: *', `Sitemap: ${site('/idx.xml')}`),
    );
    mock.route(
      '/idx.xml',
      xml(sitemapIndexXml([site('/s1.xml'), 'https://cdn.otro.test/s2.xml'])),
    );
    mock.route('/s1.xml', xml(urlsetXml([site('/p/1')])));
    mock.route('/p/1', page(1));
    const { sourceId } = await createPublicSource(t);
    const outcome = await rig.run(sourceId);
    expect(outcome.status).toBe('PARTIAL');
    expect(egress.hostsCalled()).toEqual([PUBLIC_HOST]);
    expect(summaryOf(outcome).errorCodes).toMatchObject({
      SITEMAP_OFF_DOMAIN: 1,
    });
  });

  it('Descubrimiento acotado: sin sitemap declarado ni lista del staff la ejecución falla sin reintentos y avisa al staff', async () => {
    mock.route('/robots.txt', robotsTxt('User-agent: *', 'Allow: /'));
    mock.route('/p/1', page(1));
    const admin = await platformAdmin(t);
    const { sourceId } = await createPublicSource(t);
    const outcome = await rig.run(sourceId);
    expect(outcome).toMatchObject({
      status: 'FAILED',
      exhausted: false,
      failure: { code: 'NO_DISCOVERY_SOURCE', kind: 'PERMANENT' },
    });
    expect(mock.hits(/^\/p\//)).toBe(0);
    expect(t.mailer.to(admin.email)).toHaveLength(1);
  });

  it('Descubrimiento acotado: una lista de URLs del staff reemplaza al sitemap y solo se leen sus URLs del dominio', async () => {
    basicSite(mock, 4);
    const admin = await platformAdmin(t);
    const { sourceId } = await createPublicSource(t);
    await admin
      .req('put', `/platform/sources/${sourceId}/urls`, {
        urls: [site('/p/2'), site('/p/4'), site('/p/2')],
      })
      .expect(200);
    const summary = summaryOf(await rig.run(sourceId));
    expect(summary).toMatchObject({ status: 'COMPLETED' });
    expect(summary.counts.created).toBe(2);
    expect(mock.hits('/sitemap.xml')).toBe(0);
    expect(mock.hits('/p/1')).toBe(0);
    expect(mock.hits('/p/3')).toBe(0);
    expect((await publications(sourceId)).map((p) => p.sku)).toEqual([
      'SKU-2',
      'SKU-4',
    ]);
    expect(await detailsOf(summary.runId)).toMatchObject({ usedUrlList: true });

    // Cleared: the sitemap is used again (and what the list left out comes in).
    await admin
      .req('put', `/platform/sources/${sourceId}/urls`, { urls: [] })
      .expect(200);
    advanceDay();
    expect(summaryOf(await rig.run(sourceId)).counts.created).toBe(2);
    expect(mock.hits('/sitemap.xml')).toBe(1);
  });

  it('Descubrimiento acotado: un máximo de 5.000 páginas por ejecución, se registra y no se marca nada como desaparecido', async () => {
    const TOTAL = 5200;
    mock.route(
      '/robots.txt',
      robotsTxt('User-agent: *', `Sitemap: ${site('/big.xml')}`),
    );
    const urls = Array.from({ length: TOTAL }, (_, i) => site(`/c/${i}`));
    // First run: a small site that includes the product (complete).
    mock.route(
      '/big.xml',
      xml(urlsetXml([site('/p/1'), ...urls.slice(0, 50)])),
    );
    mock.route('/p/1', page(1));
    // Cheap pages: a valid HTML document without structured data.
    for (let i = 0; i < TOTAL; i += 1)
      mock.route(`/c/${i}`, { body: '<html></html>' });
    const { sourceId } = await createPublicSource(t);
    const first = await rig.run(sourceId);
    expect(first.status).toBe('COMPLETED');
    expect(summaryOf(first).counts.created).toBe(1);

    // Second run: the site now has 5,201 pages. Only 5,000 are requested.
    advanceDay();
    mock.requests.length = 0;
    // /p/1 is no longer first: it falls beyond the cap.
    mock.route('/big.xml', xml(urlsetXml([...urls, site('/p/1')])));
    const outcome = await rig.run(sourceId);
    const summary = summaryOf(outcome);
    expect(outcome.status).toBe('PARTIAL');
    expect(summary.complete).toBe(false);
    expect(mock.hits(/^\/c\//)).toBe(5000);
    expect(mock.hits('/p/1')).toBe(0);
    expect(await detailsOf(summary.runId)).toMatchObject({
      discovered: TOTAL + 1,
      requested: 5000,
      capReached: true,
    });
    // The product that fell outside the cap is NOT declared missing.
    expect(summary.counts.missing).toBe(0);
    expect((await publications(sourceId)).map((p) => p.status)).toEqual([
      'ACTIVE',
    ]);
  }, 180_000);

  it('Descubrimiento acotado: el tope de páginas y de URLs descubiertas se puede acotar más y se informa', async () => {
    basicSite(mock, 6);
    const small = createPublicRig(t, egress, {
      limits: { maxPages: 2, maxDiscoveredUrls: 4 },
    });
    const { sourceId } = await createPublicSource(t);
    const outcome = await small.run(sourceId);
    expect(outcome.status).toBe('PARTIAL');
    expect(mock.hits(/^\/p\//)).toBe(2);
    expect(await detailsOf(summaryOf(outcome).runId)).toMatchObject({
      discovered: 4,
      discoveryTruncated: true,
      capReached: true,
    });
  });
});

describe('HU-033 Indexación pública: ejecución completa y desaparecidos', () => {
  it('Una ejecución completa marca como desaparecida una publicación que ya no está en el sitio (HU-024)', async () => {
    basicSite(mock, 3);
    const { sourceId } = await createPublicSource(t);
    expect(summaryOf(await rig.run(sourceId)).counts.created).toBe(3);

    advanceDay();
    mock.route('/sitemap.xml', xml(urlsetXml([site('/p/1'), site('/p/2')])));
    const summary = summaryOf(await rig.run(sourceId));
    expect(summary).toMatchObject({ status: 'COMPLETED', complete: true });
    expect(summary.counts.missing).toBe(1);
    const rows = await publications(sourceId);
    expect(rows.map((r) => [r.sku, r.status])).toEqual([
      ['SKU-1', 'ACTIVE'],
      ['SKU-2', 'ACTIVE'],
      ['SKU-3', 'MISSING_AT_SOURCE'],
    ]);
  });

  it('un sitemap ilegible (404) deja la ejecución PARTIAL y no marca nada como desaparecido', async () => {
    basicSite(mock, 2);
    const { sourceId } = await createPublicSource(t);
    await rig.run(sourceId);
    advanceDay();
    mock.route('/sitemap.xml', { status: 404, body: 'no' });
    const outcome = await rig.run(sourceId);
    expect(outcome.status).toBe('PARTIAL');
    expect(summaryOf(outcome).errorCodes).toMatchObject({
      SITEMAP_HTTP_404: 1,
    });
    expect((await publications(sourceId)).map((p) => p.status)).toEqual([
      'ACTIVE',
      'ACTIVE',
    ]);
  });

  it('un sitemap con XML inválido o un HTML de bloqueo sin marcas es ilegible: PARTIAL', async () => {
    basicSite(mock, 1);
    mock.route('/sitemap.xml', xml('<html><body>hola</body></html>'));
    const { sourceId } = await createPublicSource(t);
    const outcome = await rig.run(sourceId);
    expect(outcome.status).toBe('PARTIAL');
    expect(summaryOf(outcome).errorCodes).toMatchObject({ SITEMAP_INVALID: 1 });
  });

  it('una bomba de compresión en el sitemap se rechaza sin agotar la memoria', async () => {
    basicSite(mock, 1);
    const { gzipSync } = await import('node:zlib');
    mock.route('/sitemap.xml', {
      headers: { 'content-type': 'application/gzip' },
      body: gzipSync(Buffer.alloc(30 * 1024 * 1024, 0x20)),
    });
    const { sourceId } = await createPublicSource(t);
    const outcome = await rig.run(sourceId);
    expect(outcome.status).toBe('PARTIAL');
    expect(summaryOf(outcome).errorCodes).toMatchObject({
      SITEMAP_TOO_LARGE: 1,
    });
  });

  it('un sitemap vacío no declara todo desaparecido: queda PARTIAL (EMPTY_DISCOVERY)', async () => {
    basicSite(mock, 2);
    const { sourceId } = await createPublicSource(t);
    await rig.run(sourceId);
    advanceDay();
    mock.route('/sitemap.xml', xml(urlsetXml([])));
    const outcome = await rig.run(sourceId);
    expect(outcome.status).toBe('PARTIAL');
    expect(summaryOf(outcome).errorCodes).toMatchObject({ EMPTY_DISCOVERY: 1 });
    expect((await publications(sourceId)).map((p) => p.status)).toEqual([
      'ACTIVE',
      'ACTIVE',
    ]);
  });
});

describe('HU-033 Indexación pública: páginas que no se pueden leer', () => {
  it('una página no HTML, demasiado grande o con error se omite con su código y la ejecución sigue', async () => {
    mock.route(
      '/robots.txt',
      robotsTxt('User-agent: *', `Sitemap: ${site('/sitemap.xml')}`),
    );
    mock.route(
      '/sitemap.xml',
      xml(urlsetXml(['/p/1', '/pdf', '/enorme', '/gone', '/p/2'].map(site))),
    );
    mock.route('/p/1', page(1)).route('/p/2', page(2));
    mock.route('/pdf', {
      headers: { 'content-type': 'application/pdf' },
      body: '%PDF-1.4',
    });
    mock.route('/enorme', { body: 'x'.repeat(3 * 1024 * 1024) });
    mock.route('/gone', { status: 410, body: 'adiós' });
    const { sourceId } = await createPublicSource(t);
    const outcome = await rig.run(sourceId);
    const summary = summaryOf(outcome);
    expect(outcome.status).toBe('COMPLETED');
    expect(summary.counts.created).toBe(2);
    expect(summary.errorCodes).toEqual({
      PAGE_NOT_HTML: 1,
      PAGE_TOO_LARGE: 1,
      PAGE_HTTP_410: 1,
    });
    // Errors keep the run from declaring anything missing (HU-036).
    expect(summary.counts.missing).toBe(0);
  });

  it('un 500 en una página deja la ejecución PARTIAL; la ejecución continúa con las demás', async () => {
    basicSite(mock, 3);
    mock.route('/p/2', { status: 500, body: 'boom' });
    const { sourceId } = await createPublicSource(t);
    const outcome = await rig.run(sourceId);
    expect(outcome.status).toBe('PARTIAL');
    expect(summaryOf(outcome).errorCodes).toMatchObject({ PAGE_HTTP_500: 1 });
    expect(summaryOf(outcome).counts.created).toBe(2);
  });

  it('cinco fallos seguidos abortan la ejecución como error transitorio (se reintenta con espera)', async () => {
    basicSite(mock, 8);
    for (let n = 1; n <= 8; n += 1)
      mock.route(`/p/${n}`, { status: 503, body: 'down' });
    const { sourceId } = await createPublicSource(t);
    const outcome = await rig.run(sourceId);
    expect(outcome).toMatchObject({
      status: 'RETRY',
      failure: { code: 'SITE_UNREACHABLE', kind: 'TRANSIENT' },
    });
    expect(mock.hits(/^\/p\//)).toBe(5);
  });

  it('un robots.txt con 503 no rastrea nada y se reintenta', async () => {
    basicSite(mock, 2);
    mock.route('/robots.txt', { status: 503, body: 'down' });
    const { sourceId } = await createPublicSource(t);
    const outcome = await rig.run(sourceId);
    expect(outcome.status).toBe('RETRY');
    expect(mock.hits(/^\/p\//)).toBe(0);
    void text;
  });
});

describe('HU-033 Indexación pública: protección SSRF', () => {
  it('Protección SSRF: URLs del sitemap hacia IP privadas, loopback, metadatos o localhost nunca se solicitan', async () => {
    mock.route(
      '/robots.txt',
      robotsTxt('User-agent: *', `Sitemap: ${site('/sitemap.xml')}`),
    );
    mock.route(
      '/sitemap.xml',
      xml(
        urlsetXml([
          site('/p/1'),
          'https://10.0.0.5/admin',
          'https://169.254.169.254/latest/meta-data/',
          'https://127.0.0.1/',
          'https://[::1]/',
          'https://localhost/p',
          'https://192.168.1.10/x',
        ]),
      ),
    );
    mock.route('/p/1', page(1));
    const { sourceId } = await createPublicSource(t);
    const summary = summaryOf(await rig.run(sourceId));
    expect(summary.counts.created).toBe(1);
    expect(egress.hostsCalled()).toEqual([PUBLIC_HOST]);
    expect(await detailsOf(summary.runId)).toMatchObject({ offDomain: 6 });
  });

  it('Protección SSRF: una redirección hacia la red interna se rechaza antes de solicitarla', async () => {
    basicSite(mock, 2);
    mock.route('/p/1', {
      status: 302,
      headers: { location: 'http://169.254.169.254/latest/meta-data/' },
    });
    mock.route('/p/2', {
      status: 301,
      headers: { location: 'http://10.0.0.5:8080/' },
    });
    const { sourceId } = await createPublicSource(t);
    const outcome = await rig.run(sourceId);
    expect(outcome.status).toBe('COMPLETED');
    expect(summaryOf(outcome).errorCodes).toEqual({
      PAGE_EGRESS_REDIRECT_BLOCKED: 2,
    });
    expect(summaryOf(outcome).counts.created).toBe(0);
    expect(
      mock
        .paths()
        .filter(
          (p) =>
            !p.startsWith('/p/') && p !== '/robots.txt' && p !== '/sitemap.xml',
        ),
    ).toEqual([]);
  });

  it('Protección SSRF: un sitemap que redirige a la red interna nunca se sigue y la ejecución queda PARTIAL', async () => {
    mock.route(
      '/robots.txt',
      robotsTxt('User-agent: *', `Sitemap: ${site('/sitemap.xml')}`),
    );
    mock.route('/sitemap.xml', {
      status: 302,
      headers: { location: 'http://169.254.169.254/latest/meta-data/' },
    });
    const { sourceId } = await createPublicSource(t);
    const outcome = await rig.run(sourceId);
    expect(outcome.status).not.toBe('COMPLETED');
    expect(summaryOf(outcome).counts.created).toBe(0);
    // Only the site itself was contacted: the internal hop never happened.
    expect(egress.hostsCalled()).toEqual([PUBLIC_HOST]);
    expect(mock.paths()).not.toContain('/latest/meta-data/');
  });

  it('Protección SSRF: un robots.txt que redirige a la red interna no permite rastrear nada', async () => {
    mock.route('/robots.txt', {
      status: 301,
      headers: { location: 'https://10.0.0.5/robots.txt' },
    });
    mock.route('/sitemap.xml', xml(urlsetXml([site('/p/1')])));
    mock.route('/p/1', page(1));
    const { sourceId } = await createPublicSource(t);
    const outcome = await rig.run(sourceId);
    expect(outcome.status).not.toBe('COMPLETED');
    expect(await publications(sourceId)).toHaveLength(0);
    expect(egress.hostsCalled()).toEqual([PUBLIC_HOST]);
    expect(mock.paths()).not.toContain('/p/1');
  });

  it('una redirección dentro del mismo sitio se sigue y la publicación guarda la URL final', async () => {
    basicSite(mock, 1);
    mock.route('/p/1', { status: 301, headers: { location: '/nuevo/1' } });
    mock.route('/nuevo/1', page(1));
    const { sourceId } = await createPublicSource(t);
    expect((await rig.run(sourceId)).status).toBe('COMPLETED');
    const [row] = await publications(sourceId);
    expect(row?.url).toBe(site('/nuevo/1'));
    expect(row?.externalId).toBe(site('/nuevo/1'));
  });

  it('Protección SSRF: un dominio que resuelve a una IP privada no recibe ninguna conexión y la ejecución falla', async () => {
    basicSite(mock, 2);
    const { sourceId } = await createPublicSource(t, {
      domain: PRIVATE_SITE_HOST,
    });
    const outcome = await rig.run(sourceId);
    expect(outcome.status).toBe('FAILED');
    expect(mock.requests).toHaveLength(0);
  });

  it('Protección SSRF: una lista del staff con URLs hacia la red interna o de otro dominio se rechaza completa', async () => {
    const admin = await platformAdmin(t);
    const { sourceId } = await createPublicSource(t);
    for (const bad of [
      'https://10.0.0.5/x',
      'https://169.254.169.254/',
      'http://localhost/x',
      'https://localhost/x',
      'https://127.0.0.1/x',
      'https://[::1]/x',
      'https://otro.test/p',
      `https://www.${PUBLIC_HOST}/p`,
      `http://${PUBLIC_HOST}/p`,
      `https://${PUBLIC_HOST}:8443/p`,
    ]) {
      const res = await admin
        .req('put', `/platform/sources/${sourceId}/urls`, {
          urls: [site('/p/1'), bad],
        })
        .expect(400);
      expect(res.body.code).toBe('INVALID_URL');
    }
    expect(await t.prisma.sourcePublicUrl.count()).toBe(0);
  });
});

void jsonLd;
void productNode;
void html;
