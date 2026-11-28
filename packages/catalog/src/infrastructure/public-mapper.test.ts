import { describe, expect, it } from 'vitest';
import { MapperRegistry, mapRecord } from '../domain/mapper.js';
import { offerFromItem, priceFormatOfKind } from '../domain/offer.js';
import type { JsonValue } from '../domain/types.js';
import { defaultMapperRegistry } from './mappers.js';
import { mapPublicItem, publicMapper } from './public-mapper.js';

const PAGE = 'https://tienda.example.cl/p/resina';

const original = (
  product: Record<string, JsonValue>,
  extra: Record<string, JsonValue> = {},
): JsonValue => ({
  source: 'json-ld',
  pageUrl: PAGE,
  canonicalUrl: null,
  variantKey: null,
  product: { '@type': 'Product', ...product },
  group: null,
  ...extra,
});

const offer = (fields: Record<string, JsonValue> = {}): JsonValue => ({
  '@type': 'Offer',
  price: '12990',
  priceCurrency: 'CLP',
  availability: 'https://schema.org/InStock',
  ...fields,
});

describe('mapPublicItem (public@1)', () => {
  it('mapea nombre, marca, sku, GTIN, MPN, URL, precio, moneda y disponibilidad', () => {
    const item = mapPublicItem(
      original({
        name: 'Resina Compuesta Flow',
        brand: { '@type': 'Brand', name: 'Marca Ejemplo A' },
        sku: 'RES-A2',
        gtin13: '7801234567890',
        mpn: 'MPN-1',
        offers: offer(),
      }),
    );
    expect(item).toMatchObject({
      externalId: PAGE,
      title: 'Resina Compuesta Flow',
      brand: 'Marca Ejemplo A',
      sku: 'RES-A2',
      gtin: '7801234567890',
      manufacturerCode: 'MPN-1',
      url: PAGE,
      price: '12990',
      currency: 'CLP',
      stock: 'InStock',
      stockAvailability: 'IN_STOCK',
      stockQuantity: null,
      inventoryTracked: false,
      shipping: null,
    });
  });

  it('acepta la marca como texto y toma el primer GTIN declarado', () => {
    const item = mapPublicItem(
      original({ name: 'X', brand: 'Marca', gtin8: '12345670', gtin: '' }),
    );
    expect(item.brand).toBe('Marca');
    expect(item.gtin).toBe('12345670');
  });

  it.each([
    ['https://schema.org/InStock', 'IN_STOCK', 'InStock'],
    ['http://schema.org/InStock', 'IN_STOCK', 'InStock'],
    ['InStock', 'IN_STOCK', 'InStock'],
    ['schema:LimitedAvailability', 'IN_STOCK', 'LimitedAvailability'],
    ['https://schema.org/OutOfStock', 'OUT_OF_STOCK', 'OutOfStock'],
    ['https://schema.org/SoldOut', 'OUT_OF_STOCK', 'SoldOut'],
    ['https://schema.org/Discontinued', 'OUT_OF_STOCK', 'Discontinued'],
    ['https://schema.org/BackOrder', 'BACKORDER', 'BackOrder'],
    ['https://schema.org/PreOrder', 'BACKORDER', 'PreOrder'],
    ['https://schema.org/PreSale', 'BACKORDER', 'PreSale'],
    ['https://schema.org/InStoreOnly', null, 'InStoreOnly'],
    ['agotado', null, 'agotado'],
  ])(
    'la disponibilidad %s es %s y se guarda tal como se declaró (%s)',
    (declared, state, verbatim) => {
      const item = mapPublicItem(
        original({ name: 'X', offers: offer({ availability: declared }) }),
      );
      expect(item.stockAvailability).toBe(state);
      expect(item.stock).toBe(verbatim);
      expect(item.stockQuantity).toBeNull();
      expect(item.inventoryTracked).toBe(false);
    },
  );

  it('una cantidad declarada (inventoryLevel) nunca se lee como cantidad de stock', () => {
    const item = mapPublicItem(
      original({
        name: 'X',
        offers: offer({
          inventoryLevel: { '@type': 'QuantitativeValue', value: 40 },
        }),
      }),
    );
    expect(item.stockQuantity).toBeNull();
    expect(item.inventoryTracked).toBe(false);
  });

  it('precio estricto: "12.990" en CLP queda desconocido y va a revisión; "12990" vale 12990', () => {
    const strict = priceFormatOfKind('PUBLIC');
    expect(strict).toBe('STRICT');
    const ambiguous = offerFromItem(
      mapPublicItem(
        original({ name: 'X', offers: offer({ price: '12.990' }) }),
      ),
      strict,
    );
    expect(ambiguous.priceAmbiguous).toBe(true);
    expect(ambiguous.values.price).toBeNull();
    const plain = offerFromItem(
      mapPublicItem(original({ name: 'X', offers: offer({ price: '12990' }) })),
      strict,
    );
    expect(plain.priceAmbiguous).toBe(false);
    expect(plain.values.price).toBe('12990');
    const numeric = offerFromItem(
      mapPublicItem(original({ name: 'X', offers: offer({ price: 12990 }) })),
      strict,
    );
    expect(numeric.values.price).toBe('12990');
  });

  it('el precio "12990.00" en CLP también es ambiguo bajo la regla estricta (no se afloja)', () => {
    const result = offerFromItem(
      mapPublicItem(
        original({ name: 'X', offers: offer({ price: '12990.00' }) }),
      ),
      'STRICT',
    );
    expect(result.priceAmbiguous).toBe(true);
    expect(result.values.price).toBeNull();
  });

  describe('ofertas', () => {
    it('lee el precio, la moneda y el IVA de priceSpecification cuando la oferta no los trae', () => {
      const item = mapPublicItem(
        original({
          name: 'X',
          offers: {
            '@type': 'Offer',
            availability: 'InStock',
            priceSpecification: {
              '@type': 'PriceSpecification',
              price: '4990',
              priceCurrency: 'CLP',
              valueAddedTaxIncluded: false,
            },
          },
        }),
      );
      expect(item).toMatchObject({
        price: '4990',
        currency: 'CLP',
        taxStatus: 'EXCLUDED',
      });
    });

    it('el IVA incluido declarado como texto "true" se lee como incluido', () => {
      const item = mapPublicItem(
        original({
          name: 'X',
          offers: offer({
            priceSpecification: { valueAddedTaxIncluded: 'true' },
          }),
        }),
      );
      expect(item.taxStatus).toBe('INCLUDED');
    });

    it('una AggregateOffer con ofertas internas iguales da su precio', () => {
      const item = mapPublicItem(
        original({
          name: 'X',
          offers: {
            '@type': 'AggregateOffer',
            offerCount: 2,
            offers: [offer(), offer()],
          },
        }),
      );
      expect(item).toMatchObject({
        price: '12990',
        stockAvailability: 'IN_STOCK',
      });
    });

    it('una AggregateOffer con rango de precios no inventa un precio: queda desconocido', () => {
      const item = mapPublicItem(
        original({
          name: 'X',
          offers: {
            '@type': 'AggregateOffer',
            lowPrice: '9990',
            highPrice: '19990',
            priceCurrency: 'CLP',
          },
        }),
      );
      expect(item.price).toBeNull();
      expect(item.currency).toBe('CLP');
    });

    it('una AggregateOffer con lowPrice igual a highPrice es un precio', () => {
      const item = mapPublicItem(
        original({
          name: 'X',
          offers: {
            '@type': 'AggregateOffer',
            lowPrice: '9990',
            highPrice: '9990',
            priceCurrency: 'CLP',
          },
        }),
      );
      expect(item.price).toBe('9990');
    });

    it('varias ofertas con precios o disponibilidades distintas no se mezclan: quedan desconocidas', () => {
      const item = mapPublicItem(
        original({
          name: 'X',
          offers: [
            offer({ price: '1000', availability: 'InStock' }),
            offer({ price: '1200', availability: 'OutOfStock' }),
          ],
        }),
      );
      expect(item.price).toBeNull();
      expect(item.stockAvailability).toBeNull();
    });

    it('sin ofertas el producto igual se mapea, con precio y stock desconocidos', () => {
      const item = mapPublicItem(original({ name: 'Sin oferta' }));
      expect(item).toMatchObject({
        title: 'Sin oferta',
        price: null,
        currency: null,
        stock: null,
        stockAvailability: null,
        taxStatus: 'UNKNOWN',
      });
    });
  });

  describe('identidad y URL', () => {
    it('una variante tiene su propio id externo (página + clave) y hereda título y marca del grupo', () => {
      const item = mapPublicItem({
        source: 'json-ld',
        pageUrl: PAGE,
        canonicalUrl: null,
        variantKey: 'RES-A3',
        product: { '@type': 'Product', sku: 'RES-A3', offers: offer() },
        group: {
          '@type': 'ProductGroup',
          name: 'Resina Compuesta',
          brand: { name: 'Marca Ejemplo A' },
        },
      });
      expect(item).toMatchObject({
        externalId: `${PAGE}#RES-A3`,
        title: 'Resina Compuesta',
        brand: 'Marca Ejemplo A',
        sku: 'RES-A3',
      });
    });

    it('la URL del producto prevalece si es https y del mismo sitio; si no, la canónica; si no, la página', () => {
      const withCanonical = (productUrl: JsonValue) =>
        mapPublicItem(
          original(
            { name: 'X', url: productUrl },
            { canonicalUrl: 'https://tienda.example.cl/canonica' },
          ),
        ).url;
      expect(withCanonical('/p/variante')).toBe(
        'https://tienda.example.cl/p/variante',
      );
      expect(withCanonical('https://otro.example.cl/p')).toBe(
        'https://tienda.example.cl/canonica',
      );
      expect(withCanonical('http://tienda.example.cl/p')).toBe(
        'https://tienda.example.cl/canonica',
      );
      expect(mapPublicItem(original({ name: 'X' })).url).toBe(PAGE);
      expect(
        mapPublicItem(
          original(
            { name: 'X' },
            { canonicalUrl: 'https://otro.example.cl/c' },
          ),
        ).url,
      ).toBe(PAGE);
    });

    it('un nombre con @value o en una lista se lee; un original sin producto falla', () => {
      expect(
        mapPublicItem(
          original({ name: { '@value': 'Resina', '@language': 'es' } }),
        ).title,
      ).toBe('Resina');
      expect(mapPublicItem(original({ name: ['A', 'B'] })).title).toBe('A');
      expect(() => mapPublicItem({ pageUrl: PAGE })).toThrow();
      expect(() => mapPublicItem('x')).toThrow();
    });
  });

  it('el mapeador queda registrado como public@1 y mapRecord guarda el original intacto con su procedencia', () => {
    expect(publicMapper).toMatchObject({ kind: 'PUBLIC', version: 'public@1' });
    expect(defaultMapperRegistry().require('PUBLIC').version).toBe('public@1');
    expect(new MapperRegistry().register(publicMapper).get('PUBLIC')).toBe(
      publicMapper,
    );
    const payload = original({
      name: 'X',
      description: '<b>raw</b>',
      extra: 1,
    });
    const fetchedAt = new Date('2026-11-26T10:00:00Z');
    const { item, errorCode } = mapRecord(publicMapper, {
      payload,
      endpoint: PAGE,
      apiVersion: null,
      fetchedAt,
    });
    expect(errorCode).toBeNull();
    expect(item.raw).toBe(payload);
    expect(item.provenance).toEqual({
      endpoint: PAGE,
      apiVersion: null,
      fetchedAt,
      mapperVersion: 'public@1',
    });
  });
});
