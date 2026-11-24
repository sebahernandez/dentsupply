import { describe, expect, it } from 'vitest';
import {
  MAPPING_FAILED,
  MapperRegistry,
  MapperRegistryError,
  mapRecord,
  type ConnectorMapper,
  type RawRecord,
} from './mapper.js';

const mapper = (over: Partial<ConnectorMapper> = {}): ConnectorMapper => ({
  kind: 'SHOPIFY',
  version: 'shopify@1',
  resources: ['products', 'inventory'],
  map: (payload) => ({
    externalId: String((payload as { id: string }).id),
    sku: null,
    url: null,
    title: 'Producto',
    brand: null,
    price: 1000,
    currency: 'CLP',
    taxStatus: 'UNKNOWN',
    stock: 3,
    shipping: null,
    raw: { cambiado: true },
  }),
  ...over,
});

const record = (payload: unknown): RawRecord => ({
  payload: payload as RawRecord['payload'],
  endpoint: 'https://tienda.example/api',
  apiVersion: '2026-10',
  fetchedAt: new Date('2026-11-24T10:00:00Z'),
});

describe('Registro de mapeadores (HU-037)', () => {
  it('guarda el mapeador vigente de cada tipo y un mapeador nuevo lo reemplaza', () => {
    const registry = new MapperRegistry().register(mapper());
    expect(registry.require('SHOPIFY').version).toBe('shopify@1');
    registry.register(mapper({ version: 'shopify@2' }));
    expect(registry.require('SHOPIFY').version).toBe('shopify@2');
    expect(registry.get('WOOCOMMERCE')).toBeUndefined();
    expect(() => registry.require('WOOCOMMERCE')).toThrow(MapperRegistryError);
  });

  it.each(['shopify', 'shopify@', '@1', 'Shopify@1', 'shopify@v1', ''])(
    'rechaza la versión %j',
    (version) => {
      expect(() => new MapperRegistry().register(mapper({ version }))).toThrow(
        MapperRegistryError,
      );
    },
  );

  it.each(['customers', 'orders', 'checkouts', 'draft_orders'])(
    'un conector no puede pedir %s',
    (resource) => {
      expect(() =>
        new MapperRegistry().register(
          mapper({ resources: ['products', resource as 'products'] }),
        ),
      ).toThrow(/may only read/);
    },
  );
});

describe('Mapeo de un original (HU-037)', () => {
  it('el original se guarda tal como llegó, aunque el mapeador devuelva otra cosa', () => {
    const payload = { id: 'p1', extra: { a: [1, 2, 3] } };
    const { item, errorCode } = mapRecord(mapper(), record(payload));
    expect(errorCode).toBeNull();
    expect(item.raw).toBe(payload);
    expect(item.title).toBe('Producto');
  });

  it('agrega la procedencia: endpoint, versión de API, fecha y versión del mapeador', () => {
    const { item } = mapRecord(mapper(), record({ id: 'p1' }));
    expect(item.provenance).toEqual({
      endpoint: 'https://tienda.example/api',
      apiVersion: '2026-10',
      fetchedAt: new Date('2026-11-24T10:00:00Z'),
      mapperVersion: 'shopify@1',
    });
  });

  it('si el mapeador falla conserva el original y deja los campos vacíos', () => {
    const payload = { id: 'p1', datos: 'valiosos' };
    const { item, errorCode } = mapRecord(
      mapper({
        map: () => {
          throw new Error('bug del mapeador');
        },
      }),
      record(payload),
    );
    expect(errorCode).toBe(MAPPING_FAILED);
    expect(item.raw).toBe(payload);
    expect(item).toMatchObject({
      externalId: null,
      title: null,
      price: null,
      provenance: { mapperVersion: 'shopify@1' },
    });
    // Only the code travels, never the error message.
    expect(JSON.stringify(item)).not.toContain('bug del mapeador');
  });
});
