import { describe, expect, it } from 'vitest';
import { minorUnits, parseIsoCurrency } from './currency.js';
import {
  CurrencyMismatchError,
  comparePrices,
  offerValuesChanged,
  offerValuesFromItem,
  assessPrice,
  priceFormatOfKind,
  offerFromItem,
  parseStock,
  pricePerUnit,
} from './offer.js';
import type { FeedItem } from './types.js';

const item = (overrides: Partial<FeedItem> = {}): FeedItem => ({
  externalId: 'x1',
  sku: null,
  url: 'https://example.test/p/1',
  title: 'Producto',
  brand: null,
  price: '12990',
  currency: 'CLP',
  taxStatus: 'UNKNOWN',
  stock: null,
  shipping: null,
  raw: {},
  ...overrides,
});

describe('Precio por unidad solo si es exacto', () => {
  it.each([
    ['10000', 3, '3333.333333333333333333333333333333333333'],
    ['12990', 50, '259.8'],
    ['100', 8, '12.5'],
    ['1', 3, '0.3333333333333333333333333333333333333333'],
    ['0.3', 3, '0.1'],
    ['19990.5', 10, '1999.05'],
  ])(
    'precio %s / %i unidades = %s (sin redondeos intermedios)',
    (price, units, expected) => {
      expect(pricePerUnit(price, units)).toBe(expected);
    },
  );

  it('no se calcula si las unidades por envase son desconocidas', () => {
    expect(pricePerUnit('12990', null)).toBeNull();
  });

  it('no se calcula si el precio es desconocido', () => {
    expect(pricePerUnit(null, 50)).toBeNull();
  });

  it('nunca asume 1 unidad ni divide por cero', () => {
    expect(pricePerUnit('100', 0)).toBeNull();
  });
});

describe('Precio ausente o cero', () => {
  it.each([
    [null],
    [0],
    ['0'],
    ['0.00'],
    [-5],
    ['-5'],
    [''],
    [Number.NaN],
    [Number.POSITIVE_INFINITY],
  ])('%s queda desconocido, sin ambigüedad', (value) => {
    expect(assessPrice(value as FeedItem['price'], 'CLP')).toEqual({
      price: null,
      ambiguous: false,
    });
  });
});

describe('Precio ambiguo', () => {
  it.each([
    ['«12.990» en CLP', '12.990', 'CLP', null, true],
    ['12.5 (número) en CLP', 12.5, 'CLP', null, true],
    ['«12.5» en CLP', '12.5', 'CLP', null, true],
    ['«$12.990»', '$12.990', 'CLP', null, true],
    ['«12,990»', '12,990', 'CLP', null, true],
    ['«12990,5»', '12990,5', 'USD', null, true],
    ['«12.990,50»', '12.990,50', 'CLP', null, true],
    ['«1 200»', '1 200', 'CLP', null, true],
    ['« 12990»', ' 12990', 'CLP', null, true],
    ['«CLP 12990»', 'CLP 12990', 'CLP', null, true],
    ['19.999 en USD', 19.999, 'USD', null, true],
    ['«19.999» en USD', '19.999', 'USD', null, true],
    ['«12.990» en JPY', '12.990', 'JPY', null, true],
    ['«1.2345» en KWD (3 decimales)', '1.2345', 'KWD', null, true],
    ['decimales sin moneda válida', '12.5', null, null, true],
  ])(
    '%s: precio desconocido + AMBIGUOUS_PRICE',
    (_name, value, currency, price, ambiguous) => {
      expect(assessPrice(value as FeedItem['price'], currency)).toEqual({
        price,
        ambiguous,
      });
    },
  );

  it('ofrece la razón de revisión a través del ítem', () => {
    expect(
      offerFromItem(item({ price: '12.990', currency: 'CLP' })),
    ).toMatchObject({
      priceAmbiguous: true,
      values: { price: null, currency: 'CLP' },
    });
  });
});

describe('Precio exacto según la moneda', () => {
  it.each([
    ['12990 (número) en CLP', 12990, 'CLP', '12990'],
    ['«12990» en CLP', '12990', 'CLP', '12990'],
    ['«12990» en JPY', '12990', 'JPY', '12990'],
    ['19.99 (número) en USD', 19.99, 'USD', '19.99'],
    ['«19.99» en USD', '19.99', 'USD', '19.99'],
    ['«19.9» en EUR', '19.9', 'EUR', '19.9'],
    ['«1.234» en KWD', '1.234', 'KWD', '1.234'],
    ['«1.2345» en CLF', '1.2345', 'CLF', '1.2345'],
    ['entero sin moneda', '12990', null, '12990'],
  ])('%s', (_name, value, currency, expected) => {
    expect(assessPrice(value as FeedItem['price'], currency)).toEqual({
      price: expected,
      ambiguous: false,
    });
  });

  it.each([
    ['CLP', 0],
    ['JPY', 0],
    ['KRW', 0],
    ['USD', 2],
    ['EUR', 2],
    ['KWD', 3],
    ['BHD', 3],
    ['CLF', 4],
  ])('decimales menores de %s: %i', (code, units) => {
    expect(minorUnits(code)).toBe(units);
  });
});

describe('Moneda sin conversión', () => {
  it('acepta códigos ISO en cualquier capitalización', () => {
    expect(parseIsoCurrency('clp')).toBe('CLP');
    expect(parseIsoCurrency(' usd ')).toBe('USD');
  });

  it.each([
    ['$'],
    ['pesos'],
    ['XXX'],
    ['CL'],
    ['CLPP'],
    [''],
    [null],
    [undefined],
  ])('rechaza «%s» como código ISO', (value) => {
    expect(parseIsoCurrency(value)).toBeNull();
  });

  it('una moneda no ISO se marca y no se adivina', () => {
    expect(offerValuesFromItem(item({ currency: 'pesos' }))).toMatchObject({
      currency: null,
      currencyDeclared: 'pesos',
    });
  });

  it('la moneda ausente queda desconocida', () => {
    expect(offerValuesFromItem(item({ currency: null }))).toMatchObject({
      currency: null,
      currencyDeclared: null,
    });
  });

  it('compara precios de la misma moneda', () => {
    expect(
      comparePrices(
        { amount: '10', currency: 'CLP' },
        { amount: '12', currency: 'CLP' },
      ),
    ).toBe(-1);
    expect(
      comparePrices(
        { amount: '12', currency: 'CLP' },
        { amount: '12.0', currency: 'CLP' },
      ),
    ).toBe(0);
    expect(
      comparePrices(
        { amount: '13', currency: 'USD' },
        { amount: '12', currency: 'USD' },
      ),
    ).toBe(1);
  });

  it('rechaza comparar monedas distintas', () => {
    expect(() =>
      comparePrices(
        { amount: '10', currency: 'CLP' },
        { amount: '10', currency: 'USD' },
      ),
    ).toThrow(CurrencyMismatchError);
  });

  it('rechaza comparar con una moneda desconocida', () => {
    expect(() =>
      comparePrices(
        { amount: '10', currency: null },
        { amount: '10', currency: null },
      ),
    ).toThrow(CurrencyMismatchError);
  });
});

describe('Impuestos, stock y despacho según la fuente', () => {
  it.each(['INCLUDED', 'EXCLUDED', 'UNKNOWN'] as const)(
    'guarda %s tal como se declara',
    (taxStatus) => {
      expect(offerValuesFromItem(item({ taxStatus })).taxStatus).toBe(
        taxStatus,
      );
    },
  );

  it('el despacho es nulo salvo que la fuente lo declare', () => {
    expect(offerValuesFromItem(item()).shipping).toBeNull();
    expect(offerValuesFromItem(item({ shipping: '   ' })).shipping).toBeNull();
    expect(
      offerValuesFromItem(item({ shipping: 'Gratis sobre $50.000' })).shipping,
    ).toBe('Gratis sobre $50.000');
  });

  it.each([
    [null, null, 'UNKNOWN', null],
    [12, '12', 'IN_STOCK', '12'],
    [0, '0', 'OUT_OF_STOCK', '0'],
    [-3, '-3', 'OUT_OF_STOCK', '-3'],
    ['25', '25', 'IN_STOCK', '25'],
    ['12.5', '12.5', 'IN_STOCK', '12.5'],
    ['0', '0', 'OUT_OF_STOCK', '0'],
    [true, 'true', 'IN_STOCK', null],
    [false, 'false', 'OUT_OF_STOCK', null],
    ['  Disponible ', 'Disponible', 'IN_STOCK', null],
    ['agotado', 'agotado', 'OUT_OF_STOCK', null],
    ['onbackorder', 'onbackorder', 'BACKORDER', null],
    ['Bajo pedido', 'Bajo pedido', 'BACKORDER', null],
    ['pocas unidades', 'pocas unidades', 'UNKNOWN', null],
    ['', null, 'UNKNOWN', null],
  ])(
    'stock %s se conserva como se informó',
    (value, reported, state, quantity) => {
      expect(parseStock(value as FeedItem['stock'])).toEqual({
        stockReported: reported,
        stockState: state,
        stockQuantity: quantity,
      });
    },
  );

  it('una cantidad con demasiados dígitos no se guarda pero conserva la disponibilidad', () => {
    const parsed = parseStock('1' + '0'.repeat(30));
    expect(parsed.stockState).toBe('IN_STOCK');
    expect(parsed.stockQuantity).toBeNull();
  });

  it('la disponibilidad y la cantidad explícitas de un conector prevalecen', () => {
    const values = offerValuesFromItem(
      item({
        stock: 'sin dato',
        stockAvailability: 'IN_STOCK',
        stockQuantity: 8,
        inventoryTracked: true,
      }),
    );
    expect(values).toMatchObject({
      stockState: 'IN_STOCK',
      stockQuantity: '8',
      inventoryTracked: true,
    });
  });

  it('una cantidad cero con disponibilidad declarada igual es sin stock', () => {
    const values = offerValuesFromItem(
      item({
        stockAvailability: 'IN_STOCK',
        stockQuantity: 0,
        inventoryTracked: true,
      }),
    );
    expect(values.stockState).toBe('OUT_OF_STOCK');
  });

  it('la disponibilidad por pedido se conserva aunque la cantidad sea cero', () => {
    const values = offerValuesFromItem(
      item({ stockAvailability: 'BACKORDER', stockQuantity: 0 }),
    );
    expect(values.stockState).toBe('BACKORDER');
  });

  it('el seguimiento de inventario se deduce de una cantidad numérica salvo que el conector lo diga', () => {
    expect(offerValuesFromItem(item({ stock: 4 })).inventoryTracked).toBe(true);
    expect(
      offerValuesFromItem(item({ stock: 'Disponible' })).inventoryTracked,
    ).toBe(false);
    expect(
      offerValuesFromItem(item({ stock: 4, inventoryTracked: false }))
        .inventoryTracked,
    ).toBe(false);
  });
});

describe('Historial de la oferta: qué cambia', () => {
  const base = offerValuesFromItem(item({ stock: 5 }));

  it('sin cambios no hay historial', () => {
    expect(offerValuesChanged(base, { ...base })).toBe(false);
    expect(offerValuesChanged(base, { ...base, price: '12990.0' })).toBe(false);
  });

  it.each([
    ['precio', { price: '13990' }],
    ['moneda', { currency: 'USD' }],
    ['impuestos', { taxStatus: 'INCLUDED' as const }],
    ['stock', { stockReported: '0', stockState: 'OUT_OF_STOCK' as const }],
    ['cantidad', { stockQuantity: '9' }],
  ])('un cambio de %s se registra', (_name, change) => {
    expect(offerValuesChanged(base, { ...base, ...change })).toBe(true);
  });

  it('un cambio de despacho no genera historial', () => {
    expect(offerValuesChanged(base, { ...base, shipping: 'Gratis' })).toBe(
      false,
    );
  });
});

describe('Precio en formato estricto (importación de archivos)', () => {
  it.each([
    ['«12.000» en CLP puede ser 12000 en formato chileno', '12.000', 'CLP'],
    ['«12990.0» en CLP', '12990.0', 'CLP'],
    ['«12990.00» en CLP', '12990.00', 'CLP'],
    ['«19.990» en USD', '19.990', 'USD'],
    ['«19.990» en USD (explícito)', '19.990', 'USD'],
  ])('%s: precio desconocido + AMBIGUOUS_PRICE', (_name, value, currency) => {
    expect(assessPrice(value, currency)).toEqual({
      price: null,
      ambiguous: true,
    });
    expect(assessPrice(value, currency, 'STRICT')).toEqual({
      price: null,
      ambiguous: true,
    });
  });

  it('los precios exactos siguen leyéndose igual', () => {
    expect(assessPrice('12990', 'CLP')).toEqual({
      price: '12990',
      ambiguous: false,
    });
    expect(assessPrice('19.99', 'USD')).toEqual({
      price: '19.99',
      ambiguous: false,
    });
  });
});

describe('Precio en formato decimal de máquina (Shopify y WooCommerce)', () => {
  type Case = [string, string | number, string | null, string | null, boolean];
  it.each<Case>([
    ['«12990» en CLP', '12990', 'CLP', '12990', false],
    ['«12990.0» en CLP', '12990.0', 'CLP', '12990', false],
    ['«12990.00» en CLP', '12990.00', 'CLP', '12990', false],
    // In a machine decimal the dot is always the decimal separator, so
    // "12.000" is twelve pesos, not 12000.
    [
      '«12.000» en CLP es 12 (punto decimal de máquina)',
      '12.000',
      'CLP',
      '12',
      false,
    ],
    ['«19.990» en USD es 19.99', '19.990', 'USD', '19.99', false],
    ['«19.99» en USD', '19.99', 'USD', '19.99', false],
    ['«1.2340» en KWD es 1.234', '1.2340', 'KWD', '1.234', false],
    ['«12990.5» en CLP nunca se redondea', '12990.5', 'CLP', null, true],
    ['«12990.50» en CLP nunca se redondea', '12990.50', 'CLP', null, true],
    ['«19.995» en USD nunca se redondea', '19.995', 'USD', null, true],
    ['«12.990,50» sigue siendo ambiguo', '12.990,50', 'CLP', null, true],
    ['«12,990» sigue siendo ambiguo', '12,990', 'CLP', null, true],
    ['«$12990» sigue siendo ambiguo', '$12990', 'CLP', null, true],
    ['«1 200» sigue siendo ambiguo', '1 200', 'CLP', null, true],
    ['«12990 » con espacios sigue siendo ambiguo', '12990 ', 'CLP', null, true],
    ['«12990.00» sin moneda válida', '12990.00', null, '12990', false],
    ['«12990.50» sin moneda válida', '12990.50', null, null, true],
    ['cero queda desconocido', '0.00', 'CLP', null, false],
  ])('%s', (_name, value, currency, price, ambiguous) => {
    expect(assessPrice(value, currency, 'MACHINE_DECIMAL')).toEqual({
      price,
      ambiguous,
    });
  });

  it('el formato depende del tipo de fuente y es estricto si no se conoce', () => {
    expect(priceFormatOfKind('SHOPIFY')).toBe('MACHINE_DECIMAL');
    expect(priceFormatOfKind('WOOCOMMERCE')).toBe('MACHINE_DECIMAL');
    expect(priceFormatOfKind('FILE_IMPORT')).toBe('STRICT');
    expect(priceFormatOfKind('PUBLIC')).toBe('STRICT');
    expect(priceFormatOfKind(null)).toBe('STRICT');
  });

  it('el ítem se evalúa con el formato indicado', () => {
    const declared = item({ price: '12990.00', currency: 'CLP' });
    expect(offerFromItem(declared).priceAmbiguous).toBe(true);
    expect(offerFromItem(declared, 'MACHINE_DECIMAL').values.price).toBe(
      '12990',
    );
  });
});
