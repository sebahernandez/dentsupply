import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  PrismaCatalogStore,
  RemapService,
  defaultMapperRegistry,
  deriveStockPresentation,
  sanitizeDescription,
} from '@dentsupply/catalog';
import { createTestApp, resetDatabase, type TestApp } from '../support/app.js';
import { DAY_MS } from '../support/clock.js';
import {
  basicSite,
  html,
  jsonLd,
  productNode,
  productPage,
  robotsTxt,
  site,
  startMockWorld,
  urlsetXml,
  xml,
  type MockPublicSite,
  type ProductMarkup,
  type TestEgress,
} from '../support/mock-public-site.js';
import {
  createPublicRig,
  createPublicSource,
  summaryOf,
  type PublicRig,
} from '../support/public-indexing.js';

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

/** A site whose sitemap lists exactly these paths. */
function serve(pages: Record<string, ReturnType<typeof html>>): void {
  mock.route(
    '/robots.txt',
    robotsTxt('User-agent: *', `Sitemap: ${site('/sitemap.xml')}`),
  );
  mock.route('/sitemap.xml', xml(urlsetXml(Object.keys(pages).map(site))));
  for (const [path, reply] of Object.entries(pages)) mock.route(path, reply);
}

const rows = (sourceId: string) =>
  t.prisma.publication.findMany({
    where: { sourceId },
    include: { offer: true },
    orderBy: { externalId: 'asc' },
  });
const wrap = (...nodes: unknown[]) =>
  html(
    '<h1>x</h1>',
    jsonLd({ '@context': 'https://schema.org', '@graph': nodes }),
  );

describe('HU-033 Indexación pública: solo datos estructurados', () => {
  it('Solo datos estructurados: se extraen JSON-LD (@graph), microdata, variantes de ProductGroup y AggregateOffer; una página sin marcado no crea publicación y el JSON-LD mal formado se omite', async () => {
    serve({
      '/graph': wrap(
        { '@type': 'WebSite', name: 'Tienda' },
        productNode({
          name: 'Resina Compuesta Flow',
          sku: 'RES-A2',
          brand: 'Marca Ejemplo A',
          gtin13: '7801234567890',
          mpn: 'MPN-77',
          price: '12990',
        }),
      ),
      '/micro': html(`
        <div itemscope itemtype="http://schema.org/Product">
          <h1 itemprop="name">Ácido grabador 37%</h1>
          <meta itemprop="sku" content="ACI-37">
          <span itemprop="brand" itemscope itemtype="http://schema.org/Brand"><meta itemprop="name" content="Marca Ejemplo A"></span>
          <div itemprop="offers" itemscope itemtype="http://schema.org/Offer">
            <meta itemprop="priceCurrency" content="CLP">
            <span itemprop="price"> 4990 </span>
            <link itemprop="availability" href="http://schema.org/InStock">
          </div>
        </div>`),
      '/group': html(
        '<h1>g</h1>',
        jsonLd({
          '@context': 'https://schema.org',
          '@type': 'ProductGroup',
          name: 'Composite Universal',
          brand: { '@type': 'Brand', name: 'Marca Ejemplo A' },
          hasVariant: [
            productNode({
              name: 'Composite A2',
              sku: 'COMP-A2',
              price: '24990',
            }),
            productNode({
              name: 'Composite A3',
              sku: 'COMP-A3',
              price: '24990',
              availability: 'OutOfStock',
            }),
          ],
        }),
      ),
      '/aggregate': html(
        '',
        jsonLd({
          '@context': 'https://schema.org',
          '@type': 'Product',
          name: 'Con AggregateOffer',
          sku: 'AGG-1',
          offers: {
            '@type': 'AggregateOffer',
            priceCurrency: 'CLP',
            offerCount: 2,
            offers: [
              {
                '@type': 'Offer',
                price: '3000',
                priceCurrency: 'CLP',
                availability: 'InStock',
              },
              {
                '@type': 'Offer',
                price: '3000',
                priceCurrency: 'CLP',
                availability: 'InStock',
              },
            ],
          },
        }),
      ),
      '/plain': html(
        '<h1>Guantes de nitrilo</h1><p class="price">$ 5.990</p><p>En stock</p><p>SKU: GUA-1</p>',
      ),
      '/malformed': html(
        '',
        jsonLd('{"@type":"Product","name":"Roto",') +
          jsonLd({
            '@context': 'https://schema.org',
            ...productNode({ name: 'Bueno', sku: 'OK-1' }),
          }),
      ),
    });
    const { sourceId } = await createPublicSource(t);
    const outcome = await rig.run(sourceId);
    const summary = summaryOf(outcome);
    expect(outcome.status).toBe('COMPLETED');

    const list = await rows(sourceId);
    expect(
      list.map((r) => r.sku).sort((a, b) => String(a).localeCompare(String(b))),
    ).toEqual(['ACI-37', 'AGG-1', 'COMP-A2', 'COMP-A3', 'OK-1', 'RES-A2']);
    expect(list).toHaveLength(6);
    const by = (sku: string) => list.find((r) => r.sku === sku)!;

    // JSON-LD @graph: identifiers and brand as declared.
    expect(by('RES-A2')).toMatchObject({
      title: 'Resina Compuesta Flow',
      brandRaw: 'Marca Ejemplo A',
      gtin: '7801234567890',
      manufacturerCode: 'MPN-77',
      status: 'ACTIVE',
    });
    expect(by('RES-A2').offer?.price?.toString()).toBe('12990');
    expect(by('RES-A2').offer?.currency).toBe('CLP');
    // Microdata.
    expect(by('ACI-37')).toMatchObject({
      title: 'Ácido grabador 37%',
      brandRaw: 'Marca Ejemplo A',
    });
    expect(by('ACI-37').offer?.price?.toString()).toBe('4990');
    // Variants: their own publication, group brand inherited.
    expect(by('COMP-A2').externalId).toBe(`${site('/group')}#COMP-A2`);
    expect(by('COMP-A3').offer?.stockState).toBe('OUT_OF_STOCK');
    expect(by('COMP-A2').brandRaw).toBe('Marca Ejemplo A');
    // AggregateOffer with equal inner offers.
    expect(by('AGG-1').offer?.price?.toString()).toBe('3000');

    // The page without structured data created nothing and was not guessed.
    expect(list.some((r) => r.url?.endsWith('/plain'))).toBe(false);
    expect(
      await t.prisma.publication.count({
        where: { title: { contains: 'Guantes' } },
      }),
    ).toBe(0);
    expect(
      (
        await t.prisma.syncRun.findUniqueOrThrow({
          where: { id: summary.runId },
        })
      ).details,
    ).toMatchObject({
      noStructuredData: 1,
      malformedStructuredData: 1,
      productsExtracted: 6,
    });
  });

  it('Solo datos estructurados: un Product sin precio ni oferta crea la publicación con precio desconocido, nunca adivinado del HTML', async () => {
    serve({
      '/sin-precio': html(
        '<p>Precio $9.990</p>',
        jsonLd({
          '@context': 'https://schema.org',
          '@type': 'Product',
          name: 'Sin oferta',
          sku: 'NP-1',
        }),
      ),
    });
    const { sourceId } = await createPublicSource(t);
    await rig.run(sourceId);
    const [row] = await rows(sourceId);
    expect(row?.offer?.price).toBeNull();
    expect(row?.offer?.stockState).toBe('UNKNOWN');
  });

  it('Solo datos estructurados: el original guarda el bloque tal como llegó (con campos no usados y descripción sin sanitizar) y la descripción se sanitiza al mostrarla', async () => {
    const description =
      '<p>Resina <b>fotopolimerizable</b></p><script>alert(1)</script>';
    serve({
      '/p/1': html(
        '',
        jsonLd({
          '@context': 'https://schema.org',
          ...productNode({
            name: 'Resina',
            sku: 'RES-1',
            description,
            color: 'A2',
            review: { '@type': 'Review', reviewBody: 'bueno' },
          }),
        }),
      ),
    });
    const { sourceId } = await createPublicSource(t);
    await rig.run(sourceId);
    const [row] = await rows(sourceId);
    const version = await t.prisma.publicationVersion.findFirstOrThrow({
      where: { publicationId: row!.id },
    });
    const raw = version.raw as {
      source: string;
      pageUrl: string;
      product: Record<string, unknown>;
    };
    expect(raw.source).toBe('json-ld');
    expect(raw.pageUrl).toBe(site('/p/1'));
    // Stored as declared: nothing sanitized, unused attributes kept.
    expect(raw.product.description).toBe(description);
    expect(raw.product.color).toBe('A2');
    expect(raw.product.review).toEqual({
      '@type': 'Review',
      reviewBody: 'bueno',
    });
    // Sanitized only when shown.
    const shown = sanitizeDescription(raw.product.description as string);
    expect(shown).toContain('<b>fotopolimerizable</b>');
    expect(shown).not.toContain('script');
    expect(shown).not.toContain('alert');
  });

  it('el remapeo (HU-037) recalcula una publicación pública desde su original sin tocar las versiones', async () => {
    basicSite(mock, 2);
    const { sourceId } = await createPublicSource(t);
    await rig.run(sourceId);
    const before = await t.prisma.publicationVersion.count();
    const remap = new RemapService({
      store: new PrismaCatalogStore(t.prisma),
      mappers: defaultMapperRegistry(),
      clock: t.clock,
    });
    const summary = await remap.remapSource(sourceId, { force: true });
    expect(summary).toMatchObject({
      examined: 2,
      failed: 0,
      withoutOriginal: 0,
    });
    expect(await t.prisma.publicationVersion.count()).toBe(before);
    expect((await rows(sourceId)).map((r) => r.title)).toEqual([
      'Producto 1',
      'Producto 2',
    ]);
  });

  it('una segunda ejecución con el mismo contenido no duplica ni crea versiones nuevas', async () => {
    basicSite(mock, 3);
    const { sourceId } = await createPublicSource(t);
    expect(summaryOf(await rig.run(sourceId)).counts.created).toBe(3);
    t.clock.advance(DAY_MS + 60_000);
    const second = summaryOf(await rig.run(sourceId));
    expect(second.counts).toMatchObject({
      created: 0,
      unchanged: 3,
      versions: 0,
      missing: 0,
    });
    expect(await t.prisma.publicationVersion.count()).toBe(3);
  });
});

describe('HU-033 Indexación pública: URL y fecha de cada publicación', () => {
  it('URL y fecha de cada publicación: conserva la URL exacta de la página (con su consulta) y la fecha de la solicitud, con su procedencia', async () => {
    serve({
      '/catalogo/resina?color=A2&ref=feed': productPage({
        name: 'Resina',
        sku: 'R-1',
      }),
    });
    const { sourceId } = await createPublicSource(t);
    const before = t.clock.now();
    await rig.run(sourceId);
    const after = t.clock.now();

    const pageUrl = site('/catalogo/resina?color=A2&ref=feed');
    const [row] = await rows(sourceId);
    expect(row?.url).toBe(pageUrl);
    expect(row?.externalId).toBe(pageUrl);
    expect(row?.mapperVersion).toBe('public@1');
    expect(row!.lastSeenAt.getTime()).toBeGreaterThanOrEqual(before.getTime());
    const version = await t.prisma.publicationVersion.findFirstOrThrow({
      where: { publicationId: row!.id },
    });
    expect(version).toMatchObject({
      sourceKind: 'PUBLIC',
      endpoint: pageUrl,
      apiVersion: null,
      mapperVersion: 'public@1',
    });
    expect(version.fetchedAt!.getTime()).toBeGreaterThanOrEqual(
      before.getTime(),
    );
    expect(version.fetchedAt!.getTime()).toBeLessThanOrEqual(after.getTime());
  });

  it('URL y fecha de cada publicación: la URL de la publicación es la canónica del producto o la de la página, siempre https y del mismo dominio', async () => {
    serve({
      '/p/canonica': html(
        '',
        `<link rel="canonical" href="/producto/canonico">` +
          jsonLd({
            '@context': 'https://schema.org',
            ...productNode({ name: 'A', sku: 'A' }),
          }),
      ),
      '/p/externa': html(
        '',
        `<link rel="canonical" href="https://otro-sitio.test/x">` +
          jsonLd({
            '@context': 'https://schema.org',
            ...productNode({
              name: 'B',
              sku: 'B',
              url: 'http://tienda.publica.test/inseguro',
            }),
          }),
      ),
    });
    const { sourceId } = await createPublicSource(t);
    await rig.run(sourceId);
    const list = await rows(sourceId);
    expect(list.find((r) => r.sku === 'A')?.url).toBe(
      site('/producto/canonico'),
    );
    expect(list.find((r) => r.sku === 'B')?.url).toBe(site('/p/externa'));
    // Either way the request is kept as the version's endpoint.
    const versions = await t.prisma.publicationVersion.findMany({
      orderBy: { endpoint: 'asc' },
    });
    expect(versions.map((v) => v.endpoint)).toEqual([
      site('/p/canonica'),
      site('/p/externa'),
    ]);
  });
});

describe('HU-033 Indexación pública: precio estricto', () => {
  const priced = async (price: string | number, currency = 'CLP') => {
    await resetDatabase(t.prisma);
    mock.reset();
    serve({ '/p/1': productPage({ name: 'X', sku: 'X-1', price, currency }) });
    const { sourceId } = await createPublicSource(t);
    await rig.run(sourceId);
    const [row] = await rows(sourceId);
    return row!;
  };

  it('"12.990" en CLP queda desconocido y la publicación va a revisión (nunca se lee como 12990 ni 12,99)', async () => {
    const row = await priced('12.990');
    expect(row.offer?.price).toBeNull();
    expect(row.needsReview).toContain('AMBIGUOUS_PRICE');
  });

  it('"12990" vale 12990 y no va a revisión', async () => {
    const row = await priced('12990');
    expect(row.offer?.price?.toString()).toBe('12990');
    expect(row.needsReview).not.toContain('AMBIGUOUS_PRICE');
  });

  it.each([['12990.00'], ['12.000'], ['$12990'], ['12,990'], [' 12990']])(
    'el precio %j en CLP es ambiguo con la regla estricta de fuentes públicas',
    async (price) => {
      const row = await priced(price);
      expect(row.offer?.price).toBeNull();
      expect(row.needsReview).toContain('AMBIGUOUS_PRICE');
    },
  );

  it('un precio numérico (12990) y uno decimal de una moneda con decimales ("19.99" USD) se aceptan', async () => {
    expect((await priced(12990)).offer?.price?.toString()).toBe('12990');
    expect((await priced('19.99', 'USD')).offer?.price?.toString()).toBe(
      '19.99',
    );
  });
});

describe('HU-033 Indexación pública: disponibilidad', () => {
  it('la disponibilidad se guarda como stock REPORTED (InStock, OutOfStock, BackOrder, PreOrder), nunca CONFIRMED ni con cantidad', async () => {
    const mk = (
      name: string,
      availability: string,
      extra: ProductMarkup = {},
    ) =>
      productPage({
        name,
        sku: name,
        availability,
        inventoryLevel: { '@type': 'QuantitativeValue', value: 40 },
        ...extra,
      });
    serve({
      '/in': mk('IN', 'https://schema.org/InStock'),
      '/out': mk('OUT', 'https://schema.org/OutOfStock'),
      '/back': mk('BACK', 'https://schema.org/BackOrder'),
      '/pre': mk('PRE', 'https://schema.org/PreOrder'),
      '/unk': mk('UNK', 'https://schema.org/InStoreOnly'),
    });
    const { sourceId } = await createPublicSource(t);
    expect((await rig.run(sourceId)).status).toBe('COMPLETED');
    const list = await rows(sourceId);
    const stock = (sku: string) => {
      const offer = list.find((r) => r.sku === sku)!.offer!;
      return {
        offer,
        view: deriveStockPresentation({
          stockState: offer.stockState,
          stockQuantity: offer.stockQuantity?.toString() ?? null,
          inventoryTracked: offer.inventoryTracked,
          isPrivateIntegration: false,
          verifiedAt: offer.verifiedAt,
          latestRun: { status: 'COMPLETED', startedAt: new Date() },
          now: new Date(),
        }),
      };
    };
    expect(stock('IN').view).toEqual({
      state: 'REPORTED',
      availability: 'AVAILABLE',
    });
    expect(stock('OUT').view).toEqual({
      state: 'REPORTED',
      availability: 'OUT_OF_STOCK',
    });
    expect(stock('BACK').view).toEqual({
      state: 'REPORTED',
      availability: 'BACKORDER',
    });
    expect(stock('PRE').view).toEqual({
      state: 'REPORTED',
      availability: 'BACKORDER',
    });
    expect(stock('UNK').view).toEqual({ state: 'UNKNOWN', availability: null });
    for (const sku of ['IN', 'OUT', 'BACK', 'PRE', 'UNK']) {
      const { offer, view } = stock(sku);
      expect(offer.stockQuantity).toBeNull();
      expect(offer.inventoryTracked).toBe(false);
      expect(view.state).not.toBe('CONFIRMED');
    }
    expect(stock('IN').offer.stockReported).toBe('InStock');
  });

  it('un stock reportado deja de presentarse como disponible cuando la última ejecución quedó parcial (STALE)', async () => {
    serve({ '/in': productPage({ name: 'IN', sku: 'IN' }) });
    const { sourceId } = await createPublicSource(t);
    await rig.run(sourceId);
    const offer = (await rows(sourceId))[0]!.offer!;
    const view = deriveStockPresentation({
      stockState: offer.stockState,
      stockQuantity: null,
      inventoryTracked: false,
      isPrivateIntegration: false,
      verifiedAt: offer.verifiedAt,
      latestRun: {
        status: 'PARTIAL',
        startedAt: new Date(offer.verifiedAt.getTime() + 1000),
      },
      now: new Date(offer.verifiedAt.getTime() + 2000),
    });
    expect(view).toEqual({ state: 'STALE', availability: null });
  });
});
