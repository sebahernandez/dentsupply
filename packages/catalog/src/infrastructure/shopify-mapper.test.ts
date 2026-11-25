import { describe, expect, it } from 'vitest';
import { offerFromItem, priceFormatOfKind } from '../domain/offer.js';
import { MapperRegistry, mapRecord } from '../domain/mapper.js';
import type { JsonValue } from '../domain/types.js';
import { defaultMapperRegistry } from './mappers.js';
import { mapShopifyVariant, shopifyMapper } from './shopify-mapper.js';

interface Overrides {
  shop?: Record<string, JsonValue>;
  product?: Record<string, JsonValue>;
  variant?: Record<string, JsonValue>;
}

const original = (o: Overrides = {}): JsonValue => ({
  shop: {
    currencyCode: 'CLP',
    myshopifyDomain: 'tienda.myshopify.com',
    ...o.shop,
  },
  product: {
    id: 'gid://shopify/Product/10',
    title: 'Resina Compuesta Flow',
    handle: 'resina-flow',
    vendor: 'Marca Ejemplo A',
    status: 'ACTIVE',
    onlineStoreUrl: 'https://tienda.example.cl/products/resina-flow',
    ...o.product,
  },
  variant: {
    id: 'gid://shopify/ProductVariant/501',
    title: 'A2',
    sku: 'RES-A2',
    barcode: '7801234567890',
    price: '12990.0',
    inventoryQuantity: 7,
    inventoryPolicy: 'DENY',
    inventoryItem: { id: 'gid://shopify/InventoryItem/9', tracked: true },
    ...o.variant,
  },
});

describe('mapShopifyVariant (shopify@1)', () => {
  it('mapea identificadores, título, marca, precio y moneda de la tienda', () => {
    const item = mapShopifyVariant(original());
    expect(item).toMatchObject({
      externalId: 'gid://shopify/ProductVariant/501',
      sku: 'RES-A2',
      gtin: '7801234567890',
      title: 'Resina Compuesta Flow - A2',
      brand: 'Marca Ejemplo A',
      price: '12990.0',
      currency: 'CLP',
      taxStatus: 'UNKNOWN',
      url: 'https://tienda.example.cl/products/resina-flow?variant=501',
    });
  });

  it('el título no repite "Default Title" y la URL cae al dominio myshopify', () => {
    const item = mapShopifyVariant(
      original({
        variant: { title: 'Default Title' },
        product: { onlineStoreUrl: null },
      }),
    );
    expect(item.title).toBe('Resina Compuesta Flow');
    expect(item.url).toBe(
      'https://tienda.myshopify.com/products/resina-flow?variant=501',
    );
  });

  type StockCase = [
    string,
    Overrides,
    {
      availability: string;
      quantity: number | null;
      tracked: boolean;
    },
  ];
  it.each<StockCase>([
    [
      'con seguimiento y existencias',
      {},
      { availability: 'IN_STOCK', quantity: 7, tracked: true },
    ],
    [
      'con seguimiento y cantidad cero',
      { variant: { inventoryQuantity: 0 } },
      { availability: 'OUT_OF_STOCK', quantity: 0, tracked: true },
    ],
    [
      'con seguimiento, sin existencias y permite vender igual',
      { variant: { inventoryQuantity: -2, inventoryPolicy: 'CONTINUE' } },
      { availability: 'BACKORDER', quantity: -2, tracked: true },
    ],
    [
      'sin seguimiento de inventario',
      {
        variant: {
          inventoryQuantity: 0,
          inventoryItem: {
            id: 'gid://shopify/InventoryItem/9',
            tracked: false,
          },
        },
      },
      { availability: 'IN_STOCK', quantity: null, tracked: false },
    ],
    [
      'producto en borrador',
      { product: { status: 'DRAFT' } },
      { availability: 'OUT_OF_STOCK', quantity: null, tracked: false },
    ],
    [
      'producto archivado',
      { product: { status: 'ARCHIVED' } },
      { availability: 'OUT_OF_STOCK', quantity: null, tracked: false },
    ],
  ])('stock: %s', (_name, overrides, expected) => {
    const item = mapShopifyVariant(original(overrides));
    expect(item.stockAvailability).toBe(expected.availability);
    expect(item.stockQuantity).toBe(expected.quantity);
    expect(item.inventoryTracked).toBe(expected.tracked);
  });

  type PriceCase = [string, string, string | null, string | null, boolean];
  it.each<PriceCase>([
    ['CLP sin decimales', 'CLP', '12990.0', '12990', false],
    ['CLP con ceros decimales', 'CLP', '12990.00', '12990', false],
    ['CLP entero', 'CLP', '12990', '12990', false],
    ['CLP con decimales reales es ambiguo', 'CLP', '12990.50', null, true],
    ['USD con centavos', 'USD', '19.99', '19.99', false],
    ['USD con tres decimales es ambiguo', 'USD', '19.995', null, true],
    ['sin precio', 'CLP', null, null, false],
  ])('precio: %s', (_name, currency, price, expected, ambiguous) => {
    const item = mapShopifyVariant(
      original({ shop: { currencyCode: currency }, variant: { price } }),
    );
    const { values, priceAmbiguous } = offerFromItem(
      item,
      priceFormatOfKind('SHOPIFY'),
    );
    expect(values.price).toBe(expected);
    expect(priceAmbiguous).toBe(ambiguous);
    expect(values.currency).toBe(currency);
  });

  it('con seguimiento y cantidad produce la oferta con stock confirmable', () => {
    const { values } = offerFromItem(mapShopifyVariant(original()));
    expect(values).toMatchObject({
      stockState: 'IN_STOCK',
      stockQuantity: '7',
      inventoryTracked: true,
    });
  });

  it('un original incompleto falla (el pipeline lo guarda como inválido)', () => {
    expect(() => mapShopifyVariant('texto')).toThrow();
    expect(() => mapShopifyVariant({ shop: {}, product: {} })).toThrow();
  });
});

describe('shopifyMapper y su registro', () => {
  it('está versionado, solo lee productos e inventario y se registra por defecto', () => {
    expect(shopifyMapper).toMatchObject({
      kind: 'SHOPIFY',
      version: 'shopify@1',
    });
    expect([...shopifyMapper.resources].sort()).toEqual([
      'inventory',
      'products',
    ]);
    expect(defaultMapperRegistry().require('SHOPIFY').version).toBe(
      'shopify@1',
    );
    expect(() => new MapperRegistry().register(shopifyMapper)).not.toThrow();
  });

  it('conserva el original intacto y la procedencia (endpoint, versión de API, mapeador)', () => {
    const payload = original();
    const copy = structuredClone(payload);
    const fetchedAt = new Date('2026-11-24T12:00:00Z');
    const { item, errorCode } = mapRecord(shopifyMapper, {
      payload,
      endpoint: 'https://tienda.myshopify.com/admin/api/2026-10/graphql.json',
      apiVersion: '2026-10',
      fetchedAt,
    });
    expect(errorCode).toBeNull();
    expect(item.raw).toEqual(copy);
    expect(item.provenance).toEqual({
      endpoint: 'https://tienda.myshopify.com/admin/api/2026-10/graphql.json',
      apiVersion: '2026-10',
      fetchedAt,
      mapperVersion: 'shopify@1',
    });
  });
});
