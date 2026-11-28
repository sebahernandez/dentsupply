import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import { DAY_MS } from '../support/clock.js';
import {
  BOT_UA,
  PUBLIC_HOST,
  basicSite,
  html,
  jsonLd,
  productNode,
  robotsTxt,
  site,
  startMockWorld,
  type MockPublicSite,
  type MockReply,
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
const publications = (sourceId: string) =>
  t.prisma.publication.findMany({
    where: { sourceId },
    orderBy: { externalId: 'asc' },
  });

describe('HU-033 Indexación pública: solo fuentes permitidas', () => {
  it.each([
    ['PENDING_VERIFICATION'],
    ['PAUSED'],
    ['SUSPENDED'],
    ['REVOKED'],
  ] as const)(
    'Solo fuentes permitidas: una fuente %s no recibe ninguna solicitud a su sitio',
    async (status) => {
      basicSite(mock);
      const { sourceId } = await createPublicSource(t, { status });
      const outcome = await rig.run(sourceId);
      expect(outcome.status).toBe('SKIPPED');
      expect(mock.requests).toHaveLength(0);
      expect(egress.calls).toHaveLength(0);
      // The scheduler does not even ask for it.
      expect(await rig.scheduler.tick(t.clock.now())).toEqual([]);
      expect(await t.prisma.syncRun.count()).toBe(0);
    },
  );

  it('Solo fuentes permitidas: una fuente ACTIVE sin evidencia o con evidencia vencida (más de 90 días) pasa a PENDING_VERIFICATION sin solicitudes', async () => {
    basicSite(mock);
    for (const evidenceAgeDays of [null, 91]) {
      await resetDatabase(t.prisma);
      const { sourceId } = await createPublicSource(t, { evidenceAgeDays });
      const outcome = await rig.run(sourceId);
      expect(outcome.status).toBe('SKIPPED');
      expect(
        (await t.prisma.source.findUniqueOrThrow({ where: { id: sourceId } }))
          .status,
      ).toBe('PENDING_VERIFICATION');
    }
    expect(mock.requests).toHaveLength(0);
  });

  it('Solo fuentes permitidas: una fuente activa se sincroniza como máximo una vez cada 24 horas', async () => {
    basicSite(mock);
    const { sourceId } = await createPublicSource(t);
    expect((await rig.run(sourceId)).status).toBe('COMPLETED');
    const before = mock.requests.length;
    expect(await rig.scheduler.tick(t.clock.now())).toEqual([]);
    t.clock.advance(23 * 3_600_000);
    expect(await rig.scheduler.tick(t.clock.now())).toEqual([]);
    const skipped = await rig.run(sourceId);
    expect(skipped).toMatchObject({
      status: 'SKIPPED',
      reason: 'MIN_INTERVAL',
    });
    expect(mock.requests).toHaveLength(before);
    t.clock.advance(2 * 3_600_000);
    expect(await rig.scheduler.tick(t.clock.now())).toEqual([sourceId]);
    expect((await rig.run(sourceId)).status).toBe('COMPLETED');
  });
});

describe('HU-033 Indexación pública: identificación honesta', () => {
  it('Identificación honesta: toda solicitud usa el mismo User-Agent fijo con la URL de contacto, sin cookies ni credenciales', async () => {
    basicSite(mock, 4);
    mock.cookies = true; // the site tries to start a session on every answer
    const { sourceId } = await createPublicSource(t);
    expect((await rig.run(sourceId)).status).toBe('COMPLETED');

    // robots.txt (twice: the gate and the connector), sitemap and 4 pages.
    expect(mock.requests.length).toBeGreaterThanOrEqual(6);
    const agents = new Set(mock.requests.map((r) => r.headers['user-agent']));
    expect([...agents]).toEqual([BOT_UA]);
    expect(BOT_UA).toBe('DentSupplyBot/1.0 (+http://localhost:3000/bot)');
    for (const request of mock.requests) {
      expect(request.method).toBe('GET');
      expect(request.headers.cookie).toBeUndefined();
      expect(request.headers.authorization).toBeUndefined();
      expect(request.headers['proxy-authorization']).toBeUndefined();
      expect(request.headers.via).toBeUndefined();
      expect(request.headers['x-forwarded-for']).toBeUndefined();
    }
    // One origin, one client: no rotation of identity.
    expect(egress.hostsCalled()).toEqual([PUBLIC_HOST]);
  });
});

describe('HU-033 Indexación pública: robots.txt por URL', () => {
  it('robots.txt por URL: una URL que robots.txt no permite para DentSupplyBot nunca se solicita', async () => {
    basicSite(mock, 2, [
      'User-agent: *',
      'Allow: /',
      '',
      'User-agent: DentSupplyBot',
      'Disallow: /privado/',
      'Disallow: /p/3',
    ]);
    mock.route('/sitemap.xml', {
      headers: { 'content-type': 'application/xml' },
      body: `<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${[
        '/p/1',
        '/privado/secreto',
        '/p/2',
        '/p/3',
        '/p/30',
      ]
        .map((p) => `<url><loc>${site(p)}</loc></url>`)
        .join('')}</urlset>`,
    });
    mock.route('/privado/secreto', { body: 'NO' });
    mock.route('/p/3', { body: 'NO' });
    mock.route('/p/30', productPageFor('Producto 30', 'SKU-30'));
    const { sourceId } = await createPublicSource(t);
    const summary = summaryOf(await rig.run(sourceId));

    expect(mock.hits('/privado/secreto')).toBe(0);
    expect(mock.hits('/p/3')).toBe(0);
    // /p/30 only shares a prefix with a disallowed rule? No: "/p/3" blocks it too.
    expect(mock.hits('/p/30')).toBe(0);
    expect(mock.hits('/p/1')).toBe(1);
    expect(mock.hits('/p/2')).toBe(1);
    const run = await t.prisma.syncRun.findUniqueOrThrow({
      where: { id: summary.runId },
    });
    expect(run.details).toMatchObject({ skippedRobots: 3, discovered: 5 });
    expect((await publications(sourceId)).map((p) => p.sku)).toEqual([
      'SKU-1',
      'SKU-2',
    ]);
  });

  it('robots.txt por URL: el grupo de otro robot no limita a DentSupplyBot', async () => {
    basicSite(mock, 2, [
      'User-agent: OtroBot',
      'Disallow: /',
      '',
      'User-agent: *',
      'Disallow: /p/2',
      '',
      'User-agent: DentSupplyBot',
      'Allow: /',
    ]);
    const { sourceId } = await createPublicSource(t);
    expect((await rig.run(sourceId)).status).toBe('COMPLETED');
    expect(mock.hits('/p/2')).toBe(1);
  });

  it('robots.txt por URL: un sitemap que robots.txt no permite no se solicita y la ejecución queda PARTIAL', async () => {
    basicSite(mock, 2, ['User-agent: *', 'Allow: /', 'Disallow: /sitemap.xml']);
    const { sourceId } = await createPublicSource(t);
    const outcome = await rig.run(sourceId);
    expect(outcome.status).toBe('PARTIAL');
    expect(mock.hits('/sitemap.xml')).toBe(0);
    expect(mock.hits(/^\/p\//)).toBe(0);
    expect(summaryOf(outcome).errorCodes).toMatchObject({
      SITEMAP_ROBOTS_DISALLOWED: 1,
    });
  });

  it('robots.txt por URL: si robots.txt no permite las rutas de productos la fuente pasa a PAUSED y no se solicita ninguna página', async () => {
    basicSite(mock, 2, ['User-agent: DentSupplyBot', 'Disallow: /']);
    const { sourceId } = await createPublicSource(t);
    const admin = await platformAdmin(t);
    const outcome = await rig.run(sourceId);
    expect(outcome).toMatchObject({
      status: 'SKIPPED',
      reason: 'ROBOTS_DISALLOWED',
    });
    expect(mock.hits('/sitemap.xml')).toBe(0);
    expect(mock.hits(/^\/p\//)).toBe(0);
    expect(
      (await t.prisma.source.findUniqueOrThrow({ where: { id: sourceId } }))
        .status,
    ).toBe('PAUSED');
    expect(t.mailer.to(admin.email)).toHaveLength(1);
  });

  it('robots.txt por URL: sin robots.txt (404) rige lo permitido pero hace falta una lista de URLs del staff', async () => {
    mock.route('/p/1', productPageFor('Producto 1', 'SKU-1'));
    const { sourceId } = await createPublicSource(t);
    const outcome = await rig.run(sourceId);
    // Nothing declares a sitemap and the staff registered no list.
    expect(outcome).toMatchObject({ status: 'FAILED' });
    expect(mock.hits('/p/1')).toBe(0);
  });
});

function productPageFor(name: string, sku: string): MockReply {
  return html(
    '<h1>x</h1>',
    jsonLd({
      '@context': 'https://schema.org',
      ...productNode({ name, sku, price: '1000' }),
    }),
  );
}

describe('HU-033 Indexación pública: controles de acceso', () => {
  const CLOUDFLARE_PAGE = html(
    '<h1>Un momento…</h1><script>window._cf_chl_opt={cvId:"3"};</script>',
  ).body as string;
  const BLOCKS: [string, MockReply, string, number | null][] = [
    ['401', { status: 401, body: 'login' }, 'ACCESS_HTTP_401', null],
    ['403', { status: 403, body: 'forbidden' }, 'ACCESS_HTTP_403', null],
    [
      '429 con Retry-After',
      { status: 429, headers: { 'retry-after': '120' }, body: 'slow down' },
      'ACCESS_HTTP_429',
      120_000,
    ],
    [
      'desafío Cloudflare con cf-mitigated',
      {
        status: 200,
        headers: { 'cf-mitigated': 'challenge' },
        body: '<html><title>Just a moment...</title></html>',
      },
      'ACCESS_CHALLENGE',
      null,
    ],
    [
      'página de desafío Cloudflare (503, _cf_chl_opt)',
      { status: 503, body: CLOUDFLARE_PAGE },
      'ACCESS_CHALLENGE',
      null,
    ],
    [
      'formulario CAPTCHA',
      html(
        '<form action="/captcha/verify" method="post"><div class="g-recaptcha" data-sitekey="k"></div><button>Verificar</button></form>',
      ),
      'ACCESS_CHALLENGE',
      null,
    ],
  ];

  it.each(BLOCKS)(
    'Controles de acceso: %s detiene la ejecución (PARTIAL), no marca desaparecidas, no reintenta y no intenta resolver nada',
    async (_name, reply, code, retryAfterMs) => {
      basicSite(mock, 5);
      const { sourceId } = await createPublicSource(t);
      expect((await rig.run(sourceId)).status).toBe('COMPLETED');
      expect(await publications(sourceId)).toHaveLength(5);

      advanceDay();
      mock.requests.length = 0;
      mock.route('/p/2', reply);
      const outcome = await rig.run(sourceId);
      const summary = summaryOf(outcome);

      expect(outcome.status).toBe('PARTIAL');
      expect(summary).toMatchObject({
        complete: false,
        stop: { code, retryAfterMs },
      });
      // Stopped at once: the blocked URL once, nothing after it.
      expect(mock.hits('/p/1')).toBe(1);
      expect(mock.hits('/p/2')).toBe(1);
      for (const later of ['/p/3', '/p/4', '/p/5']) {
        expect(mock.hits(later)).toBe(0);
      }
      // Never worked around: only GETs of known URLs, no login or challenge.
      expect(mock.requests.every((r) => r.method === 'GET')).toBe(true);
      expect(
        mock
          .paths()
          .every((p) =>
            ['/robots.txt', '/sitemap.xml', '/p/1', '/p/2'].includes(p),
          ),
      ).toBe(true);
      // Nothing is declared missing.
      expect(summary.counts.missing).toBe(0);
      const rows = await publications(sourceId);
      expect(rows.map((r) => r.status)).toEqual(Array(5).fill('ACTIVE'));
      // Recorded on the run, with the reason.
      const run = await t.prisma.syncRun.findUniqueOrThrow({
        where: { id: summary.runId },
      });
      expect(run).toMatchObject({ status: 'PARTIAL', stopReason: code });
    },
  );

  it('Controles de acceso: un 403 en robots.txt o en el sitemap también detiene la ejecución sin pedir páginas', async () => {
    for (const blocked of ['/robots.txt', '/sitemap.xml']) {
      await resetDatabase(t.prisma);
      mock.reset();
      basicSite(mock, 3);
      mock.route(blocked, { status: 403, body: 'no' });
      const { sourceId } = await createPublicSource(t);
      const outcome = await rig.run(sourceId);
      // robots.txt 403 is a 4xx for the gate (allowed) but a block here.
      expect(outcome.status).toBe('PARTIAL');
      expect(summaryOf(outcome).stop?.code).toBe('ACCESS_HTTP_403');
      expect(mock.hits(/^\/p\//)).toBe(0);
    }
  });

  it('Controles de acceso: el Retry-After pospone la siguiente ejecución (el planificador no la pide antes)', async () => {
    basicSite(mock, 3);
    const { sourceId } = await createPublicSource(t);
    mock.route('/p/1', {
      status: 429,
      headers: { 'retry-after': String(3 * 86_400) },
    });
    const first = await rig.run(sourceId);
    const startedAt = (
      await t.prisma.syncRun.findUniqueOrThrow({
        where: { id: summaryOf(first).runId },
      })
    ).startedAt;
    const source = await t.prisma.source.findUniqueOrThrow({
      where: { id: sourceId },
    });
    expect(source.syncNotBefore?.getTime()).toBe(
      startedAt.getTime() + 3 * 86_400_000,
    );
    // After the usual 24 hours the site still asked us to wait.
    advanceDay();
    mock.requests.length = 0;
    expect(await rig.scheduler.tick(t.clock.now())).toEqual([]);
    expect(await rig.run(sourceId)).toMatchObject({
      status: 'SKIPPED',
      reason: 'RETRY_AFTER',
    });
    expect(mock.requests).toHaveLength(0);
    // Once it has passed the source is due again.
    t.clock.advance(3 * DAY_MS);
    expect(await rig.scheduler.tick(t.clock.now())).toEqual([sourceId]);
  });

  it('Controles de acceso: un Retry-After desmesurado se acota a 7 días', async () => {
    basicSite(mock, 1);
    mock.route('/p/1', {
      status: 429,
      headers: { 'retry-after': String(90 * 86_400) },
    });
    const { sourceId } = await createPublicSource(t);
    const outcome = await rig.run(sourceId);
    const run = await t.prisma.syncRun.findUniqueOrThrow({
      where: { id: summaryOf(outcome).runId },
    });
    const source = await t.prisma.source.findUniqueOrThrow({
      where: { id: sourceId },
    });
    expect(source.syncNotBefore?.getTime()).toBe(
      run.startedAt.getTime() + 7 * 86_400_000,
    );
  });

  it('Controles de acceso: un widget de captcha en una página de producto real no detiene la ejecución', async () => {
    basicSite(mock, 2);
    mock.route(
      '/p/1',
      html(
        `<h1>Producto 1</h1><p>${'Descripción larga del producto. '.repeat(80)}</p><div class="g-recaptcha" data-sitekey="k"></div>` +
          jsonLd({
            '@context': 'https://schema.org',
            ...productNode({ name: 'Producto 1', sku: 'SKU-1' }),
          }),
      ),
    );
    const { sourceId } = await createPublicSource(t);
    expect((await rig.run(sourceId)).status).toBe('COMPLETED');
  });
});

describe('HU-033 Indexación pública: bloqueos repetidos', () => {
  const block = () => mock.route('/p/2', { status: 403, body: 'no' });
  const unblock = () =>
    mock.route('/p/2', productPageFor('Producto 2', 'SKU-2'));
  const statusOf = async (sourceId: string) =>
    await t.prisma.source.findUniqueOrThrow({ where: { id: sourceId } });

  it('Bloqueos repetidos: dos ejecuciones seguidas detenidas por controles de acceso dejan la fuente en PAUSED con el motivo y un solo correo al staff', async () => {
    basicSite(mock, 3);
    block();
    const admin = await platformAdmin(t);
    const { sourceId } = await createPublicSource(t);

    expect((await rig.run(sourceId)).status).toBe('PARTIAL');
    expect((await statusOf(sourceId)).status).toBe('ACTIVE');
    expect(t.mailer.to(admin.email)).toHaveLength(0);

    advanceDay();
    expect((await rig.run(sourceId)).status).toBe('PARTIAL');
    const paused = await statusOf(sourceId);
    expect(paused).toMatchObject({
      status: 'PAUSED',
      statusReason: 'ACCESS_CONTROL_REPEATED',
    });
    const mails = t.mailer.to(admin.email);
    expect(mails).toHaveLength(1);
    expect(mails[0]?.text).toContain('control de acceso');
    expect(mails[0]?.text).toMatch(/DS-[0-9A-F]{8}/);
    expect(
      await t.prisma.auditEvent.count({
        where: { action: 'source.access_blocked_paused', targetId: sourceId },
      }),
    ).toBe(1);

    // Paused: nothing is requested any more.
    advanceDay();
    mock.requests.length = 0;
    expect(await rig.run(sourceId)).toMatchObject({
      status: 'SKIPPED',
      reason: 'SOURCE_PAUSED',
    });
    expect(mock.requests).toHaveLength(0);
    expect(t.mailer.to(admin.email)).toHaveLength(1);
  });

  it('Bloqueos repetidos: una ejecución exitosa reinicia la cuenta', async () => {
    basicSite(mock, 3);
    const admin = await platformAdmin(t);
    const { sourceId } = await createPublicSource(t);

    block();
    expect((await rig.run(sourceId)).status).toBe('PARTIAL');
    advanceDay();
    unblock();
    expect((await rig.run(sourceId)).status).toBe('COMPLETED');
    advanceDay();
    block();
    expect((await rig.run(sourceId)).status).toBe('PARTIAL');
    expect((await statusOf(sourceId)).status).toBe('ACTIVE');
    expect(t.mailer.to(admin.email)).toHaveLength(0);

    // Two in a row again, after the success: now it pauses.
    advanceDay();
    expect((await rig.run(sourceId)).status).toBe('PARTIAL');
    expect((await statusOf(sourceId)).status).toBe('PAUSED');
    expect(t.mailer.to(admin.email)).toHaveLength(1);
  });
});

describe('HU-033 Indexación pública: ritmo y Crawl-delay', () => {
  it('Crawl-delay: se espera el Crawl-delay de robots.txt entre solicitudes (evidencia por términos de uso)', async () => {
    basicSite(mock, 3, ['User-agent: *', 'Allow: /', 'Crawl-delay: 5']);
    const { sourceId } = await createPublicSource(t);
    expect((await rig.run(sourceId)).status).toBe('COMPLETED');
    // robots.txt, sitemap and 3 pages through the connector: 4 waits.
    expect(egress.sleeps).toEqual([5000, 5000, 5000, 5000]);
    const spaced = egress.calls.filter((c) => c.minIntervalMs !== undefined);
    expect(spaced.every((c) => (c.minIntervalMs ?? 0) >= 5000)).toBe(true);
  });

  it('Crawl-delay: con permiso escrito (sin lectura en la compuerta) el conector igual lo respeta', async () => {
    basicSite(mock, 3, ['User-agent: *', 'Allow: /', 'Crawl-delay: 7']);
    const { sourceId } = await createPublicSource(t, {
      basis: 'WRITTEN_PERMISSION',
    });
    expect((await rig.run(sourceId)).status).toBe('COMPLETED');
    expect(egress.sleeps).toEqual([7000, 7000, 7000, 7000]);
  });

  it('Ritmo: sin Crawl-delay se espacian las solicitudes al menos 1 segundo (máximo 1 por segundo)', async () => {
    basicSite(mock, 3);
    const { sourceId } = await createPublicSource(t);
    expect((await rig.run(sourceId)).status).toBe('COMPLETED');
    expect(egress.sleeps).toEqual([1000, 1000, 1000, 1000]);
  });

  it('Ritmo: un Crawl-delay menor que 1 segundo no baja del mínimo de 1 segundo', async () => {
    basicSite(mock, 2, ['User-agent: *', 'Allow: /', 'Crawl-delay: 0.2']);
    const { sourceId } = await createPublicSource(t, {
      basis: 'WRITTEN_PERMISSION',
    });
    expect((await rig.run(sourceId)).status).toBe('COMPLETED');
    expect(egress.sleeps.every((ms) => ms === 1000)).toBe(true);
  });
});

void robotsTxt;
