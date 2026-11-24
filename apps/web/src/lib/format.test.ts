import { describe, expect, it } from 'vitest';
import { describeUserAgent, formatRelativeTime } from './format';

describe('describeUserAgent', () => {
  it('summarizes common browsers', () => {
    expect(
      describeUserAgent(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36',
      ),
    ).toBe('Chrome en macOS');
    expect(
      describeUserAgent(
        'Mozilla/5.0 (X11; Linux x86_64; rv:120.0) Firefox/120.0',
      ),
    ).toBe('Firefox en Linux');
  });
  it('handles a missing user agent', () => {
    expect(describeUserAgent(null)).toBe('Dispositivo desconocido');
  });
});

describe('formatRelativeTime', () => {
  const now = new Date('2026-11-20T12:00:00.000Z');
  const ago = (ms: number) => new Date(now.getTime() - ms).toISOString();
  const SECOND = 1000;
  const MINUTE = 60 * SECOND;
  const HOUR = 60 * MINUTE;
  const DAY = 24 * HOUR;

  it.each([
    ['0 segundos', 0, 'hace menos de un minuto'],
    ['59 segundos', 59 * SECOND, 'hace menos de un minuto'],
    ['1 minuto', MINUTE, 'hace 1 minuto'],
    ['5 minutos', 5 * MINUTE, 'hace 5 minutos'],
    ['59 minutos', 59 * MINUTE, 'hace 59 minutos'],
    ['1 hora', HOUR, 'hace 1 hora'],
    ['3 horas y media', 3.5 * HOUR, 'hace 3 horas'],
    ['23 horas', 23 * HOUR, 'hace 23 horas'],
    ['1 día', DAY, 'hace 1 día'],
    ['2 días', 2 * DAY + HOUR, 'hace 2 días'],
    ['una fecha futura', -5 * MINUTE, 'hace menos de un minuto'],
  ])('describe %s', (_name, elapsed, expected) => {
    expect(formatRelativeTime(ago(elapsed), now)).toBe(expected);
  });
});
