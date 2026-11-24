import { describe, expect, it } from 'vitest';
import type { StockView } from '@/lib/api/types';
import {
  describeDeclaredStock,
  describeStock,
  describeStockQuantity,
} from './labels';

describe('describeStock', () => {
  it.each<[string, StockView, string]>([
    [
      'confirmado disponible',
      { state: 'CONFIRMED', availability: 'AVAILABLE' },
      'Disponible · Confirmado por la tienda del proveedor',
    ],
    [
      'confirmado sin stock',
      { state: 'CONFIRMED', availability: 'OUT_OF_STOCK' },
      'Sin stock · Confirmado por la tienda del proveedor',
    ],
    [
      'confirmado bajo pedido',
      { state: 'CONFIRMED', availability: 'BACKORDER' },
      'Bajo pedido · Confirmado por la tienda del proveedor',
    ],
    [
      'informado disponible',
      { state: 'REPORTED', availability: 'AVAILABLE' },
      'Disponible según el proveedor',
    ],
    [
      'informado sin stock',
      { state: 'REPORTED', availability: 'OUT_OF_STOCK' },
      'Sin stock según el proveedor',
    ],
    [
      'informado bajo pedido',
      { state: 'REPORTED', availability: 'BACKORDER' },
      'Bajo pedido según el proveedor',
    ],
    [
      'desconocido',
      { state: 'UNKNOWN', availability: null },
      'Stock desconocido',
    ],
    [
      'desactualizado sin fecha',
      { state: 'STALE', availability: 'AVAILABLE' },
      'Stock desactualizado',
    ],
  ])('describe el stock %s', (_name, stock, expected) => {
    expect(describeStock(stock)).toBe(expected);
  });

  it('agrega la última verificación al stock desactualizado', () => {
    const text = describeStock(
      { state: 'STALE', availability: 'AVAILABLE' },
      '2026-11-10T12:00:00.000Z',
    );
    expect(text).toMatch(/^Stock desactualizado · Última verificación: /);
    expect(text).not.toMatch(/Disponible/);
  });
});

describe('staff stock labels', () => {
  it('describe la disponibilidad declarada y la cantidad exacta', () => {
    expect(describeDeclaredStock('IN_STOCK')).toBe('En stock');
    expect(describeDeclaredStock('OUT_OF_STOCK')).toBe('Sin stock');
    expect(describeDeclaredStock('BACKORDER')).toBe('Bajo pedido');
    expect(describeDeclaredStock('UNKNOWN')).toBe('Stock desconocido');
    expect(describeStockQuantity('12')).toBe('Cantidad: 12');
  });
});
