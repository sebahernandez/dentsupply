import { describe, expect, it } from 'vitest';
import {
  coverageEnd,
  crossedThresholds,
  formatSantiago,
  isSubscribed,
  parseSantiagoLocal,
  rejectPeriod,
  subscriptionStatus,
} from './subscription-policy.js';

const d = (iso: string) => new Date(iso);
const period = (startsAt: string, endsAt: string) => ({
  startsAt: d(startsAt),
  endsAt: d(endsAt),
});

describe('rejectPeriod', () => {
  const existing = [period('2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z')];

  it('rechaza un término anterior o igual al inicio', () => {
    expect(
      rejectPeriod(period('2026-03-01T00:00:00Z', '2026-03-01T00:00:00Z'), []),
    ).toBe('ENDS_NOT_AFTER_START');
    expect(
      rejectPeriod(period('2026-03-02T00:00:00Z', '2026-03-01T00:00:00Z'), []),
    ).toBe('ENDS_NOT_AFTER_START');
  });

  it('rechaza períodos que se superponen, aunque sea por un instante', () => {
    expect(
      rejectPeriod(
        period('2026-01-31T23:59:59Z', '2026-03-01T00:00:00Z'),
        existing,
      ),
    ).toBe('OVERLAPS');
    expect(
      rejectPeriod(
        period('2025-12-01T00:00:00Z', '2026-01-01T00:00:01Z'),
        existing,
      ),
    ).toBe('OVERLAPS');
    expect(
      rejectPeriod(
        period('2026-01-10T00:00:00Z', '2026-01-20T00:00:00Z'),
        existing,
      ),
    ).toBe('OVERLAPS');
  });

  it('acepta períodos contiguos y disjuntos', () => {
    expect(
      rejectPeriod(
        period('2026-02-01T00:00:00Z', '2026-03-01T00:00:00Z'),
        existing,
      ),
    ).toBeNull();
    expect(
      rejectPeriod(
        period('2025-12-01T00:00:00Z', '2026-01-01T00:00:00Z'),
        existing,
      ),
    ).toBeNull();
    expect(
      rejectPeriod(
        period('2026-05-01T00:00:00Z', '2026-06-01T00:00:00Z'),
        existing,
      ),
    ).toBeNull();
  });
});

describe('subscriptionStatus', () => {
  const periods = [
    period('2026-01-01T00:00:00Z', '2026-02-01T00:00:00Z'),
    period('2026-02-01T00:00:00Z', '2026-03-01T00:00:00Z'),
    period('2026-06-01T00:00:00Z', '2026-07-01T00:00:00Z'),
  ];

  it('vigente desde el inicio y hasta el término exclusivo, sin gracia', () => {
    expect(isSubscribed(periods, d('2026-01-01T00:00:00Z'))).toBe(true);
    expect(isSubscribed(periods, d('2026-02-28T23:59:59.999Z'))).toBe(true);
    expect(isSubscribed(periods, d('2026-03-01T00:00:00Z'))).toBe(false);
    expect(isSubscribed(periods, d('2025-12-31T23:59:59Z'))).toBe(false);
  });

  it('encadena períodos contiguos al calcular el fin de la cobertura', () => {
    expect(coverageEnd(periods, d('2026-01-15T00:00:00Z'))).toEqual(
      d('2026-03-01T00:00:00Z'),
    );
    expect(coverageEnd(periods, d('2026-04-01T00:00:00Z'))).toBeNull();
  });

  it('distingue vigente, próxima, vencida y sin períodos', () => {
    expect(subscriptionStatus(periods, d('2026-01-15T00:00:00Z')).state).toBe(
      'ACTIVE',
    );
    const upcoming = subscriptionStatus(periods, d('2026-04-01T00:00:00Z'));
    expect(upcoming.state).toBe('UPCOMING');
    expect(upcoming.startsAt).toEqual(d('2026-06-01T00:00:00Z'));
    expect(subscriptionStatus(periods, d('2026-08-01T00:00:00Z')).state).toBe(
      'EXPIRED',
    );
    expect(subscriptionStatus([], d('2026-08-01T00:00:00Z')).state).toBe(
      'NONE',
    );
  });
});

describe('crossedThresholds', () => {
  const end = d('2026-12-31T00:00:00Z');
  const daysBefore = (n: number, extraMs = 0) =>
    new Date(end.getTime() - n * 86_400_000 + extraMs);

  it('no cruza ningún umbral con más de 14 días', () => {
    expect(crossedThresholds(end, daysBefore(14, -1))).toEqual([]);
  });
  it('cruza 14 a 14 días y 3 a 3 días', () => {
    expect(crossedThresholds(end, daysBefore(14))).toEqual([14]);
    expect(crossedThresholds(end, daysBefore(3))).toEqual([3, 14]);
  });
  it('no avisa una vez vencida', () => {
    expect(crossedThresholds(end, end)).toEqual([]);
  });
});

describe('America/Santiago', () => {
  it('interpreta una fecha sola como las 00:00 de Santiago (verano UTC-3, invierno UTC-4)', () => {
    expect(parseSantiagoLocal('2026-12-31')).toEqual(d('2026-12-31T03:00:00Z'));
    expect(parseSantiagoLocal('2026-07-01')).toEqual(d('2026-07-01T04:00:00Z'));
  });

  it('interpreta fecha y hora locales', () => {
    expect(parseSantiagoLocal('2026-12-31T23:59')).toEqual(
      d('2027-01-01T02:59:00Z'),
    );
    expect(parseSantiagoLocal('2026-07-01T10:30:15')).toEqual(
      d('2026-07-01T14:30:15Z'),
    );
  });

  it('resuelve una hora inexistente (cambio de hora) al primer instante válido', () => {
    const resolved = parseSantiagoLocal('2026-09-06T00:30');
    expect(resolved).not.toBeNull();
    expect(formatSantiago(resolved!)).toBe('06-09-2026 01:30');
  });

  it('rechaza fechas inexistentes, texto libre y desfases explícitos', () => {
    expect(parseSantiagoLocal('2026-02-30')).toBeNull();
    expect(parseSantiagoLocal('2026-13-01')).toBeNull();
    expect(parseSantiagoLocal('mañana')).toBeNull();
    expect(parseSantiagoLocal('2026-12-31T10:00:00Z')).toBeNull();
    expect(parseSantiagoLocal('2026-12-31T25:00')).toBeNull();
  });

  it('formatea en hora de Santiago', () => {
    expect(formatSantiago(d('2026-12-31T03:00:00Z'))).toBe('31-12-2026 00:00');
  });
});
