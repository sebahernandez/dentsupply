import { describe, expect, it } from 'vitest';
import {
  PRIVACY_THRESHOLD,
  anonymizeActor,
  closedWeeks,
  figureOf,
  isWeekClosed,
  weekStartOf,
} from './analytics-week.js';

describe('semanas de analítica (HU-055, America/Santiago, lunes a domingo)', () => {
  it('la semana empieza el lunes local', () => {
    // 2026-12-05 is a Saturday.
    expect(weekStartOf(new Date('2026-12-05T15:00:00Z'))).toBe('2026-11-30');
    // Sunday 23:30 in Santiago (UTC-3 in summer) is Monday 02:30 UTC.
    expect(weekStartOf(new Date('2026-12-07T02:30:00Z'))).toBe('2026-11-30');
    // Monday 00:30 local is still Sunday 03:30 UTC of the same day.
    expect(weekStartOf(new Date('2026-12-07T03:30:00Z'))).toBe('2026-12-07');
  });

  it('una semana está cerrada cuando empezó la siguiente', () => {
    const now = new Date('2026-12-05T15:00:00Z');
    expect(isWeekClosed('2026-11-30', now)).toBe(false);
    expect(isWeekClosed('2026-11-23', now)).toBe(true);
  });

  it('la ventana son las últimas 12 semanas cerradas, de la más antigua a la más reciente', () => {
    const weeks = closedWeeks(new Date('2026-12-05T15:00:00Z'), 12);
    expect(weeks).toHaveLength(12);
    expect(weeks[11]).toBe('2026-11-23');
    expect(weeks[0]).toBe('2026-09-07');
  });
});

describe('umbral de privacidad', () => {
  const week = { weekStart: '2026-11-23', appearances: 40 };
  it('menos de 5 personas distintas no muestra números', () => {
    expect(
      figureOf({
        ...week,
        incomplete: false,
        distinctPeople: PRIVACY_THRESHOLD - 1,
      }),
    ).toEqual({ weekStart: '2026-11-23', status: 'BELOW_THRESHOLD' });
  });
  it('5 personas o más muestran las apariciones', () => {
    expect(
      figureOf({
        ...week,
        incomplete: false,
        distinctPeople: PRIVACY_THRESHOLD,
      }),
    ).toEqual({ weekStart: '2026-11-23', status: 'OK', appearances: 40 });
  });
  it('una semana fallida es incompleta aunque haya números', () => {
    expect(figureOf({ ...week, incomplete: true, distinctPeople: 50 })).toEqual(
      { weekStart: '2026-11-23', status: 'INCOMPLETE' },
    );
  });
});

describe('anonimización', () => {
  it('el mismo actor con la misma sal da el mismo valor y con otra sal otro', () => {
    expect(anonymizeActor('user-1', 'sal-a')).toBe(
      anonymizeActor('user-1', 'sal-a'),
    );
    expect(anonymizeActor('user-1', 'sal-a')).not.toBe(
      anonymizeActor('user-1', 'sal-b'),
    );
    expect(anonymizeActor('user-1', 'sal-a')).not.toContain('user-1');
  });
});
