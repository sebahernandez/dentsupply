import { describe, expect, it } from 'vitest';
import {
  FRESHNESS_THRESHOLD_HOURS,
  deriveStockPresentation,
  hasIncompleteCoverage,
  isStale,
  type LatestRun,
  type StockInput,
} from './freshness.js';

const H = 3_600_000;
const now = new Date('2026-11-24T12:00:00Z');
const ago = (hours: number) => new Date(now.getTime() - hours * H);
const run = (
  status: LatestRun['status'],
  startedHoursAgo: number,
): LatestRun => ({ status, startedAt: ago(startedHoursAgo) });

describe('Umbral de frescura (HU-034)', () => {
  it('es una sola constante de 72 horas', () => {
    expect(FRESHNESS_THRESHOLD_HOURS).toBe(72);
  });

  it.each([
    [0, false],
    [71, false],
    [72, false],
    [72.01, true],
    [73, true],
    [500, true],
  ])('verificado hace %s horas: desactualizado = %s', (hours, stale) => {
    expect(isStale(ago(hours), undefined, now)).toBe(stale);
    expect(isStale(ago(hours), run('COMPLETED', 1), now)).toBe(stale);
  });

  it('una sincronización fallida o parcial posterior a la verificación la desactualiza aunque sea reciente', () => {
    expect(isStale(ago(2), run('FAILED', 1), now)).toBe(true);
    expect(isStale(ago(2), run('PARTIAL', 1), now)).toBe(true);
  });

  it('una falla anterior a la verificación no la afecta', () => {
    expect(isStale(ago(2), run('FAILED', 5), now)).toBe(false);
  });

  it('una sincronización completa posterior la mantiene vigente', () => {
    expect(isStale(ago(10), run('COMPLETED', 1), now)).toBe(false);
  });

  it('sin fecha de verificación solo se desactualiza por una falla', () => {
    expect(isStale(null, undefined, now)).toBe(false);
    expect(isStale(null, run('COMPLETED', 1), now)).toBe(false);
    expect(isStale(null, run('FAILED', 1), now)).toBe(true);
  });

  it('la cobertura es incompleta solo con una falla o una corrida parcial', () => {
    expect(hasIncompleteCoverage(run('FAILED', 1))).toBe(true);
    expect(hasIncompleteCoverage(run('PARTIAL', 1))).toBe(true);
    expect(hasIncompleteCoverage(run('COMPLETED', 1))).toBe(false);
    expect(hasIncompleteCoverage(undefined)).toBe(false);
  });
});

const base: StockInput = {
  stockState: 'IN_STOCK',
  stockQuantity: '7',
  inventoryTracked: true,
  isPrivateIntegration: true,
  verifiedAt: ago(1),
  latestRun: run('COMPLETED', 1),
  now,
};

describe('Estado del stock (HU-035)', () => {
  it.each([
    [
      'integración privada con inventario y cantidad, fresca, con stock',
      {},
      { state: 'CONFIRMED', availability: 'AVAILABLE' },
    ],
    [
      'cantidad cero confirmada: sin stock',
      { stockQuantity: '0', stockState: 'OUT_OF_STOCK' },
      { state: 'CONFIRMED', availability: 'OUT_OF_STOCK' },
    ],
    [
      'cantidad negativa confirmada: sin stock, nunca una cantidad negativa',
      { stockQuantity: '-4', stockState: 'OUT_OF_STOCK' },
      { state: 'CONFIRMED', availability: 'OUT_OF_STOCK' },
    ],
    [
      'tienda privada sin seguimiento de inventario: informado',
      { inventoryTracked: false, stockQuantity: null },
      { state: 'REPORTED', availability: 'AVAILABLE' },
    ],
    [
      'disponibilidad sin cantidad verificable: informado',
      { stockQuantity: null },
      { state: 'REPORTED', availability: 'AVAILABLE' },
    ],
    [
      'fuente pública (schema.org) con stock: informado aunque tenga cantidad',
      { isPrivateIntegration: false },
      { state: 'REPORTED', availability: 'AVAILABLE' },
    ],
    [
      'informado sin stock',
      {
        isPrivateIntegration: false,
        stockState: 'OUT_OF_STOCK',
        stockQuantity: null,
      },
      { state: 'REPORTED', availability: 'OUT_OF_STOCK' },
    ],
    [
      'informado bajo pedido',
      {
        isPrivateIntegration: false,
        stockState: 'BACKORDER',
        stockQuantity: null,
      },
      { state: 'REPORTED', availability: 'BACKORDER' },
    ],
    [
      'sin ningún dato de stock',
      { stockState: 'UNKNOWN', stockQuantity: null, inventoryTracked: false },
      { state: 'UNKNOWN', availability: null },
    ],
    [
      'sin dato de stock y vencido sigue siendo desconocido',
      { stockState: 'UNKNOWN', stockQuantity: null, verifiedAt: ago(200) },
      { state: 'UNKNOWN', availability: null },
    ],
    [
      'verificado hace más de 72 horas: desactualizado, nunca disponible',
      { verifiedAt: ago(73) },
      { state: 'STALE', availability: null },
    ],
    [
      'última sincronización fallida después de la verificación: desactualizado',
      { latestRun: run('FAILED', 0.5) },
      { state: 'STALE', availability: null },
    ],
    [
      'última sincronización parcial: desactualizado',
      { latestRun: run('PARTIAL', 0.5) },
      { state: 'STALE', availability: null },
    ],
    [
      'un informado vencido también es desactualizado',
      {
        isPrivateIntegration: false,
        stockQuantity: null,
        verifiedAt: ago(100),
      },
      { state: 'STALE', availability: null },
    ],
  ] as [string, Partial<StockInput>, unknown][])(
    '%s',
    (_name, override, expected) => {
      expect(deriveStockPresentation({ ...base, ...override })).toEqual(
        expected,
      );
    },
  );

  it('el resultado nunca incluye una cantidad', () => {
    const result = deriveStockPresentation({ ...base, stockQuantity: '7391' });
    expect(JSON.stringify(result)).not.toContain('7391');
    expect(Object.keys(result).sort()).toEqual(['availability', 'state']);
  });

  it('un stock desactualizado nunca se presenta como disponible, en ninguna combinación', () => {
    for (const stockState of [
      'IN_STOCK',
      'BACKORDER',
      'OUT_OF_STOCK',
    ] as const) {
      for (const isPrivateIntegration of [true, false]) {
        for (const latestRun of [undefined, run('FAILED', 0.1)]) {
          const result = deriveStockPresentation({
            ...base,
            stockState,
            isPrivateIntegration,
            verifiedAt: latestRun ? ago(1) : ago(80),
            latestRun,
          });
          expect(result).toEqual({ state: 'STALE', availability: null });
        }
      }
    }
  });
});
