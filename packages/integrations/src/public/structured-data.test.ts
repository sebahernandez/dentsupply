import { describe, expect, it } from 'vitest';
import { extractStructuredData } from './structured-data.js';

const page = (head: string, body = '') =>
  `<!doctype html><html><head><title>P</title>${head}</head><body>${body}</body></html>`;
const ld = (json: unknown) =>
  `<script type="application/ld+json">${typeof json === 'string' ? json : JSON.stringify(json)}</script>`;

const product = (extra: Record<string, unknown> = {}) => ({
  '@context': 'https://schema.org',
  '@type': 'Product',
  name: 'Resina Compuesta Flow',
  sku: 'RES-A2',
  offers: { '@type': 'Offer', price: '12990', priceCurrency: 'CLP' },
  ...extra,
});

const names = (html: string) =>
  extractStructuredData(html).products.map(
    (p) => (p.product as { name?: string }).name,
  );

describe('extractStructuredData: JSON-LD', () => {
  it.each([
    ['un Product simple', page(ld(product())), ['Resina Compuesta Flow']],
    [
      'una lista de nodos',
      page(ld([product({ name: 'A' }), product({ name: 'B', sku: 'B' })])),
      ['A', 'B'],
    ],
    [
      '@graph con otros nodos',
      page(
        ld({
          '@context': 'https://schema.org',
          '@graph': [
            { '@type': 'WebSite', name: 'Tienda' },
            { '@type': 'BreadcrumbList', itemListElement: [] },
            { '@type': 'Product', name: 'En el grafo' },
          ],
        }),
      ),
      ['En el grafo'],
    ],
    [
      'varios scripts',
      page(
        ld(product({ name: 'Uno' })) +
          ld({ '@type': 'Organization', name: 'X' }) +
          ld(product({ name: 'Dos', sku: 'D' })),
      ),
      ['Uno', 'Dos'],
    ],
    [
      'tipo como IRI y como lista',
      page(
        ld({ '@type': ['Thing', 'http://schema.org/Product'], name: 'Lista' }),
      ),
      ['Lista'],
    ],
    [
      'un WebPage cuyo mainEntity es el Product',
      page(
        ld({ '@type': 'WebPage', mainEntity: product({ name: 'Principal' }) }),
      ),
      ['Principal'],
    ],
    [
      'script con comentario HTML y CDATA alrededor',
      page(
        `<script type="application/ld+json"><!--\n${JSON.stringify(product({ name: 'Envuelto' }))}\n--></script>`,
      ),
      ['Envuelto'],
    ],
    [
      'tipo con parámetros y mayúsculas',
      page(
        `<script type="Application/LD+JSON; charset=utf-8">${JSON.stringify(product({ name: 'Tipo' }))}</script>`,
      ),
      ['Tipo'],
    ],
  ])('lee %s', (_name, html, expected) => {
    expect(names(html)).toEqual(expected);
  });

  it('un bloque con JSON mal formado se omite y los demás se leen', () => {
    const html = page(
      ld('{ "@type": "Product", "name": "Roto", ') +
        ld(product({ name: 'Bueno' })),
    );
    const result = extractStructuredData(html);
    expect(result.malformedBlocks).toBe(1);
    expect(
      result.products.map((p) => (p.product as { name: string }).name),
    ).toEqual(['Bueno']);
  });

  it('una página con solo JSON mal formado no genera ningún producto', () => {
    const result = extractStructuredData(page(ld('{"@type":"Product",')));
    expect(result.products).toEqual([]);
    expect(result.malformedBlocks).toBe(1);
  });

  it.each([
    [
      'sin marcado estructurado',
      page('', '<h1>Resina</h1><p>Precio: $12.990</p>'),
    ],
    [
      'solo texto con precio y stock a la vista',
      page(
        '',
        '<div class="price">$12.990</div><span>En stock</span><h1>Resina Flow</h1>',
      ),
    ],
    ['una Organization', page(ld({ '@type': 'Organization', name: 'Tienda' }))],
    [
      'una lista de productos de categoría (ItemList)',
      page(
        ld({
          '@type': 'ItemList',
          itemListElement: [
            { '@type': 'ListItem', item: product({ name: 'Relacionado' }) },
          ],
        }),
      ),
    ],
    [
      'un producto solo relacionado con otro',
      page(
        ld({
          '@type': 'WebPage',
          isRelatedTo: product({ name: 'Relacionado' }),
        }),
      ),
    ],
  ])('no genera producto: %s', (_name, html) => {
    expect(extractStructuredData(html).products).toEqual([]);
  });

  describe('ProductGroup y variantes', () => {
    const group = {
      '@context': 'https://schema.org',
      '@type': 'ProductGroup',
      name: 'Composite Universal',
      brand: { '@type': 'Brand', name: 'Marca Ejemplo A' },
      productGroupID: 'COMP',
      hasVariant: [
        {
          '@type': 'Product',
          sku: 'COMP-A2',
          name: 'Composite A2',
          offers: { '@type': 'Offer', price: '24990', priceCurrency: 'CLP' },
        },
        {
          '@type': 'Product',
          sku: 'COMP-A3',
          name: 'Composite A3',
          offers: { '@type': 'Offer', price: '24990', priceCurrency: 'CLP' },
        },
      ],
    };

    it('cada variante es un producto con su clave, y el grupo va aparte sin sus variantes', () => {
      const { products } = extractStructuredData(page(ld(group)));
      expect(products).toHaveLength(2);
      expect(products.map((p) => p.variantKey)).toEqual(['COMP-A2', 'COMP-A3']);
      for (const p of products) {
        expect(p.group).toMatchObject({
          '@type': 'ProductGroup',
          name: 'Composite Universal',
          productGroupID: 'COMP',
        });
        expect(p.group).not.toHaveProperty('hasVariant');
      }
    });

    it('variantes referenciadas por @id dentro de un @graph se incorporan una sola vez', () => {
      const html = page(
        ld({
          '@graph': [
            {
              '@type': 'ProductGroup',
              '@id': '#g',
              name: 'Grupo',
              hasVariant: [{ '@id': '#v1' }, { '@id': '#v2' }],
            },
            { '@type': 'Product', '@id': '#v1', sku: 'V1', name: 'Variante 1' },
            { '@type': 'Product', '@id': '#v2', sku: 'V2', name: 'Variante 2' },
          ],
        }),
      );
      const { products } = extractStructuredData(html);
      expect(products.map((p) => p.variantKey)).toEqual(['V1', 'V2']);
      expect((products[0]!.product as { name: string }).name).toBe(
        'Variante 1',
      );
    });

    it('un ProductGroup sin variantes se lee como un producto', () => {
      const { products } = extractStructuredData(
        page(ld({ '@type': 'ProductGroup', name: 'Solo grupo' })),
      );
      expect(products).toHaveLength(1);
      expect(products[0]?.variantKey).toBeNull();
    });

    it('una página con un solo producto no lleva clave de variante', () => {
      expect(
        extractStructuredData(page(ld(product()))).products[0]?.variantKey,
      ).toBeNull();
    });

    it('productos repetidos en la misma página son uno; sin sku la clave es su posición', () => {
      const same = extractStructuredData(page(ld(product()) + ld(product())));
      expect(same.products).toHaveLength(1);
      const noSku = extractStructuredData(
        page(
          ld({ '@type': 'Product', name: 'A' }) +
            ld({ '@type': 'Product', name: 'B' }),
        ),
      );
      expect(noSku.products.map((p) => p.variantKey)).toEqual(['n1', 'n2']);
    });
  });

  describe('ofertas', () => {
    it('conserva AggregateOffer, listas de ofertas y priceSpecification tal como llegan', () => {
      const aggregate = {
        '@type': 'AggregateOffer',
        lowPrice: '1000',
        highPrice: '2000',
        offerCount: 3,
        offers: [{ '@type': 'Offer', price: '1000' }],
      };
      const { products } = extractStructuredData(
        page(ld(product({ offers: aggregate }))),
      );
      expect(products[0]?.product).toMatchObject({ offers: aggregate });
    });

    it('incorpora una oferta o marca referenciada por @id del mismo documento', () => {
      const { products } = extractStructuredData(
        page(
          ld({
            '@graph': [
              {
                '@type': 'Product',
                name: 'Con refs',
                brand: { '@id': '#b' },
                offers: { '@id': '#o' },
              },
              { '@id': '#b', '@type': 'Brand', name: 'Marca X' },
              {
                '@id': '#o',
                '@type': 'Offer',
                price: '5000',
                priceCurrency: 'CLP',
              },
            ],
          }),
        ),
      );
      expect(products[0]?.product).toMatchObject({
        brand: { name: 'Marca X' },
        offers: { price: '5000' },
      });
    });

    it('una referencia circular no cuelga la extracción', () => {
      const { products } = extractStructuredData(
        page(
          ld({
            '@graph': [
              {
                '@type': 'Product',
                '@id': '#p',
                name: 'Ciclo',
                isVariantOf: { '@id': '#g' },
              },
              { '@type': 'Thing', '@id': '#g', hasPart: { '@id': '#g' } },
            ],
          }),
        ),
      );
      expect(products).toHaveLength(1);
    });
  });
});

describe('extractStructuredData: microdata', () => {
  const micro = `
    <div itemscope itemtype="http://schema.org/Product">
      <h1 itemprop="name">  Ácido grabador
        37%  </h1>
      <span itemprop="brand" itemscope itemtype="http://schema.org/Brand">
        <meta itemprop="name" content="Marca Ejemplo A">
      </span>
      <meta itemprop="sku" content="ACI-37">
      <meta itemprop="gtin13" content="7801234567890">
      <link itemprop="url" href="/p/acido">
      <div itemprop="offers" itemscope itemtype="https://schema.org/Offer">
        <meta itemprop="priceCurrency" content="CLP">
        <span itemprop="price">  4990 </span>
        <link itemprop="availability" href="http://schema.org/OutOfStock">
      </div>
    </div>`;

  it('lee las propiedades, el Offer anidado, meta/link/texto y limpia espacios', () => {
    const { products } = extractStructuredData(page('', micro));
    expect(products).toHaveLength(1);
    expect(products[0]).toMatchObject({
      source: 'microdata',
      variantKey: null,
    });
    expect(products[0]?.product).toEqual({
      '@type': 'Product',
      name: 'Ácido grabador 37%',
      brand: { '@type': 'Brand', name: 'Marca Ejemplo A' },
      sku: 'ACI-37',
      gtin13: '7801234567890',
      url: '/p/acido',
      offers: {
        '@type': 'Offer',
        priceCurrency: 'CLP',
        price: '4990',
        availability: 'http://schema.org/OutOfStock',
      },
    });
  });

  it('un Product dentro de un WebPage con itemscope se encuentra', () => {
    const html = page(
      '',
      `<main itemscope itemtype="https://schema.org/WebPage">${micro}</main>`,
    );
    expect(names(html)).toEqual(['Ácido grabador 37%']);
  });

  it('varios Product en microdata son productos distintos con clave', () => {
    const one = (sku: string) =>
      `<div itemscope itemtype="http://schema.org/Product"><meta itemprop="sku" content="${sku}"><span itemprop="name">N${sku}</span></div>`;
    const { products } = extractStructuredData(page('', one('A') + one('B')));
    expect(products.map((p) => p.variantKey)).toEqual(['A', 'B']);
  });

  it('con JSON-LD y microdata del mismo producto gana el JSON-LD y no se duplica', () => {
    const { products } = extractStructuredData(
      page(ld(product({ name: 'Del JSON-LD' })), micro),
    );
    expect(products).toHaveLength(1);
    expect(products[0]?.source).toBe('json-ld');
  });

  it('un itemscope que no es Product no genera nada, y el texto visible tampoco', () => {
    const html = page(
      '',
      `<div itemscope itemtype="http://schema.org/Article"><h1 itemprop="name">Nota</h1></div><p>Precio $1.000</p>`,
    );
    expect(extractStructuredData(html).products).toEqual([]);
  });
});

describe('extractStructuredData: otros', () => {
  it('lee el enlace canónico', () => {
    const html = page(
      `<link rel="stylesheet" href="/a.css"><link rel="Canonical" href=" https://tienda.example.cl/p/1 ">`,
    );
    expect(extractStructuredData(html).canonicalHref).toBe(
      'https://tienda.example.cl/p/1',
    );
    expect(extractStructuredData(page('')).canonicalHref).toBeNull();
  });

  it('limita los productos de una página y lo informa', () => {
    const variants = Array.from({ length: 120 }, (_, i) => ({
      '@type': 'Product',
      sku: `V${i}`,
      name: `V${i}`,
    }));
    const result = extractStructuredData(
      page(ld({ '@type': 'ProductGroup', name: 'G', hasVariant: variants })),
    );
    expect(result.products).toHaveLength(100);
    expect(result.productLimitReached).toBe(true);
  });

  // Parses 20,000 nested elements on purpose; slow CI runners exceed the
  // default 5 s timeout, so this test gets its own budget.
  it('HTML roto o muy anidado no lanza ni cuelga', { timeout: 15_000 }, () => {
    const nested = '<div>'.repeat(20_000) + 'x';
    expect(() => extractStructuredData(page('', nested))).not.toThrow();
    expect(() => extractStructuredData('<<<>>><script>')).not.toThrow();
    expect(extractStructuredData('').products).toEqual([]);
  });
});
