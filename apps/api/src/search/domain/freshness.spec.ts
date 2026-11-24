import { describe, expect, it } from 'vitest';
import { hasIncompleteCoverage, isStale } from './freshness.js';

const at = (iso: string) => new Date(iso);
const verified = at('2026-11-20T10:00:00Z');

describe('isStale', () => {
  it('es desactualizada solo si la última sincronización posterior falló o fue parcial', () => {
    expect(
      isStale(verified, {
        status: 'FAILED',
        startedAt: at('2026-11-21T00:00:00Z'),
      }),
    ).toBe(true);
    expect(
      isStale(verified, {
        status: 'PARTIAL',
        startedAt: at('2026-11-21T00:00:00Z'),
      }),
    ).toBe(true);
  });

  it('no inventa umbrales de antigüedad', () => {
    expect(isStale(at('2020-01-01T00:00:00Z'), undefined)).toBe(false);
    expect(
      isStale(at('2020-01-01T00:00:00Z'), {
        status: 'COMPLETED',
        startedAt: at('2026-11-21T00:00:00Z'),
      }),
    ).toBe(false);
  });

  it('una corrida fallida anterior a la verificación no la afecta', () => {
    expect(
      isStale(verified, {
        status: 'FAILED',
        startedAt: at('2026-11-19T00:00:00Z'),
      }),
    ).toBe(false);
  });

  it('sin fecha de verificación y con falla, se marca desactualizada', () => {
    expect(
      isStale(null, {
        status: 'FAILED',
        startedAt: at('2026-11-21T00:00:00Z'),
      }),
    ).toBe(true);
  });
});

describe('hasIncompleteCoverage', () => {
  it('falla o parcial implican cobertura incompleta', () => {
    expect(
      hasIncompleteCoverage({ status: 'FAILED', startedAt: verified }),
    ).toBe(true);
    expect(
      hasIncompleteCoverage({ status: 'PARTIAL', startedAt: verified }),
    ).toBe(true);
    expect(
      hasIncompleteCoverage({ status: 'COMPLETED', startedAt: verified }),
    ).toBe(false);
    expect(hasIncompleteCoverage(undefined)).toBe(false);
  });
});
