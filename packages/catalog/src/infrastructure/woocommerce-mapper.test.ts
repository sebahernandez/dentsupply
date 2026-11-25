import { describe, expect, it } from 'vitest';
import { MapperRegistry, mapRecord } from '../domain/mapper.js';
import { offerFromItem, priceFormatOfKind } from '../domain/offer.js';
import type { JsonValue } from '../domain/types.js';
import { defaultMapperRegistry } from './mappers.js';
import { mapWooCommerceItem, woocommerceMapper } from './woocommerce-mapper.js';

interface Overrides {
  store?: Record<string, JsonValue>;
  product?: Record<string, JsonValue>;
  variation?: Record<string, JsonValue> | null;
}

const original = (o: Overrides = {}): JsonValue => ({
  store: { currency: 'CLP', origin: 'https://tienda.example.cl', ...o.store },
  product: {
    id: 10,
    name: 'Resina Compuesta Flow',
    permalink: 'https://tienda.example.cl/producto/resina-flow/',
    type: 'simple',
    status: 'publish',
    sku: 'RES-A2',
    price: '12990',
    regular_price: '12990',
    manage_stock: true,
    stock_quantity: 7,
    stock_status: 'instock',
    backorders: 'no',
    global_unique_id: '7801234567890',
    brands: [{ id: 3, name: 'Marca Ejemplo A', slug: 'marca-ejemplo-a' }],
    meta_data: [],
    ...o.product,
  },
  variation: o.variation === undefined ? null : o.variation,
});

describe('mapWooCommerceItem (woocommerce@1)', () => {
  it('mapea identificadores, título, marca, GTIN, precio y moneda de la tienda', () => {
    expect(mapWooCommerceItem(original())).toMatchObject({
      externalId: '10',
      sku: 'RES-A2',
      gtin: '7801234567890',
      title: 'Resina Compuesta Flow',
      brand: 'Marca Ejemplo A',
      price: '12990',
      currency: 'CLP',
      taxStatus: 'UNKNOWN',
      url: 'https://tienda.example.cl/producto/resina-flow/',
    });
  });

  type StockCase = [
    string,
    Record<string, JsonValue>,
    {
      availability: string | null;
      quantity: number | null;
      tracked: boolean;
    },
  ];
  it.each<StockCase>([
    [
      'manage_stock con cantidad: confirmado',
      { manage_stock: true, stock_quantity: 7, stock_status: 'instock' },
      { availability: 'IN_STOCK', quantity: 7, tracked: true },
    ],
    [
      'manage_stock con cantidad cero sin pedidos pendientes: sin stock',
      { manage_stock: true, stock_quantity: 0, stock_status: 'outofstock' },
      { availability: 'OUT_OF_STOCK', quantity: 0, tracked: true },
    ],
    [
      'manage_stock con cantidad negativa: sin stock',
      { manage_stock: true, stock_quantity: -2, stock_status: 'onbackorder' },
      { availability: 'OUT_OF_STOCK', quantity: -2, tracked: true },
    ],
    [
      'manage_stock en cero que permite pedidos pendientes: bajo pedido',
      {
        manage_stock: true,
        stock_quantity: 0,
        stock_status: 'onbackorder',
        backorders: 'notify',
      },
      { availability: 'BACKORDER', quantity: 0, tracked: true },
    ],
    [
      'sin manage_stock y instock: informado, sin cantidad',
      { manage_stock: false, stock_quantity: null, stock_status: 'instock' },
      { availability: 'IN_STOCK', quantity: null, tracked: false },
    ],
    [
      'sin manage_stock y outofstock',
      { manage_stock: false, stock_quantity: null, stock_status: 'outofstock' },
      { availability: 'OUT_OF_STOCK', quantity: null, tracked: false },
    ],
    [
      'sin manage_stock y onbackorder',
      {
        manage_stock: false,
        stock_quantity: null,
        stock_status: 'onbackorder',
      },
      { availability: 'BACKORDER', quantity: null, tracked: false },
    ],
    [
      'sin manage_stock y sin estado: desconocido',
      { manage_stock: false, stock_quantity: null, stock_status: '' },
      { availability: null, quantity: null, tracked: false },
    ],
    [
      'una cantidad ignorada si no se gestiona el inventario',
      { manage_stock: false, stock_quantity: 5, stock_status: 'instock' },
      { availability: 'IN_STOCK', quantity: null, tracked: false },
    ],
  ])('stock: %s', (_name, product, expected) => {
    const item = mapWooCommerceItem(original({ product }));
    expect(item.stockAvailability ?? null).toBe(expected.availability);
    expect(item.stockQuantity ?? null).toBe(expected.quantity);
    expect(item.inventoryTracked).toBe(expected.tracked);
  });

  describe('variaciones', () => {
    const variable = {
      type: 'variable',
      name: 'Composite Universal',
      permalink: 'https://tienda.example.cl/producto/composite/',
      sku: 'COMP',
      price: '',
      manage_stock: false,
      stock_quantity: null,
      global_unique_id: '',
      brands: [],
    };

    it('cada variación es su propia publicación con su SKU, precio y enlace', () => {
      const item = mapWooCommerceItem(
        original({
          product: variable,
          variation: {
            id: 101,
            sku: 'COMP-A2',
            price: '24990',
            regular_price: '24990',
            permalink: 'https://tienda.example.cl/producto/composite/?a=A2',
            manage_stock: true,
            stock_quantity: 3,
            stock_status: 'instock',
            backorders: 'no',
            attributes: [{ id: 1, name: 'Tono', option: 'A2' }],
            global_unique_id: '7801234500001',
          },
        }),
      );
      expect(item).toMatchObject({
        externalId: '101',
        sku: 'COMP-A2',
        title: 'Composite Universal - A2',
        price: '24990',
        gtin: '7801234500001',
        url: 'https://tienda.example.cl/producto/composite/?a=A2',
        stockAvailability: 'IN_STOCK',
        stockQuantity: 3,
        inventoryTracked: true,
      });
    });

    it('una variación sin SKU no hereda el del producto y sin precio usa el regular', () => {
      const item = mapWooCommerceItem(
        original({
          product: variable,
          variation: {
            id: 102,
            sku: '',
            price: '',
            regular_price: '19990',
            manage_stock: false,
            stock_status: 'outofstock',
            attributes: [],
          },
        }),
      );
      expect(item).toMatchObject({
        externalId: '102',
        sku: null,
        title: 'Composite Universal',
        price: '19990',
        stockAvailability: 'OUT_OF_STOCK',
      });
    });

    it('con manage_stock "parent" usa la gestión de stock del producto', () => {
      const item = mapWooCommerceItem(
        original({
          product: {
            ...variable,
            manage_stock: true,
            stock_quantity: 12,
            stock_status: 'instock',
          },
          variation: {
            id: 103,
            price: '1000',
            manage_stock: 'parent',
            stock_quantity: null,
            stock_status: 'instock',
            attributes: [],
          },
        }),
      );
      expect(item).toMatchObject({
        stockAvailability: 'IN_STOCK',
        stockQuantity: 12,
        inventoryTracked: true,
      });
    });
  });

  it('el GTIN cae a los metadatos de los plugins más comunes', () => {
    const item = mapWooCommerceItem(
      original({
        product: {
          global_unique_id: '',
          meta_data: [
            { id: 1, key: '_otro', value: 'x' },
            { id: 2, key: '_wc_gla_gtin', value: '4006381333931' },
          ],
        },
      }),
    );
    expect(item.gtin).toBe('4006381333931');
    expect(
      mapWooCommerceItem(original({ product: { global_unique_id: '' } })).gtin,
    ).toBeNull();
  });

  it('sin marca declarada la marca queda vacía', () => {
    expect(
      mapWooCommerceItem(original({ product: { brands: [] } })).brand,
    ).toBeNull();
    expect(
      mapWooCommerceItem(original({ product: { brands: null } })).brand,
    ).toBeNull();
  });

  type PriceCase = [string, string, string | null, string | null, boolean];
  it.each<PriceCase>([
    ['CLP entero', 'CLP', '12990', '12990', false],
    ['CLP con ceros decimales', 'CLP', '12990.00', '12990', false],
    ['CLP con decimales reales es ambiguo', 'CLP', '12990.50', null, true],
    ['USD con centavos', 'USD', '19.99', '19.99', false],
    [
      'USD con tres decimales distintos de cero es ambiguo',
      'USD',
      '19.995',
      null,
      true,
    ],
    ['sin precio', 'CLP', '', null, false],
  ])('precio: %s', (_name, currency, price, expected, ambiguous) => {
    const item = mapWooCommerceItem(
      original({ store: { currency }, product: { price, regular_price: '' } }),
    );
    const { values, priceAmbiguous } = offerFromItem(
      item,
      priceFormatOfKind('WOOCOMMERCE'),
    );
    expect(values.price).toBe(expected);
    expect(priceAmbiguous).toBe(ambiguous);
    expect(values.currency).toBe(currency);
  });

  it('un original incompleto falla (el pipeline lo guarda como inválido)', () => {
    expect(() => mapWooCommerceItem('texto')).toThrow();
    expect(() => mapWooCommerceItem({ store: {} })).toThrow();
  });
});

describe('woocommerceMapper y su registro', () => {
  it('está versionado, solo lee productos e inventario y se registra por defecto', () => {
    expect(woocommerceMapper).toMatchObject({
      kind: 'WOOCOMMERCE',
      version: 'woocommerce@1',
    });
    expect([...woocommerceMapper.resources].sort()).toEqual([
      'inventory',
      'products',
    ]);
    expect(defaultMapperRegistry().require('WOOCOMMERCE').version).toBe(
      'woocommerce@1',
    );
    expect(() =>
      new MapperRegistry().register(woocommerceMapper),
    ).not.toThrow();
  });

  it('conserva el original intacto y la procedencia (endpoint, wc/v3, mapeador)', () => {
    const payload = original();
    const copy = structuredClone(payload);
    const fetchedAt = new Date('2026-11-24T12:00:00Z');
    const { item, errorCode } = mapRecord(woocommerceMapper, {
      payload,
      endpoint: 'https://tienda.example.cl/wp-json/wc/v3/products',
      apiVersion: 'wc/v3',
      fetchedAt,
    });
    expect(errorCode).toBeNull();
    expect(item.raw).toEqual(copy);
    expect(item.provenance).toEqual({
      endpoint: 'https://tienda.example.cl/wp-json/wc/v3/products',
      apiVersion: 'wc/v3',
      fetchedAt,
      mapperVersion: 'woocommerce@1',
    });
  });
});
