import { describe, expect, it } from 'vitest';
import { safeNext, withNext } from './safe-redirect';

describe('safeNext', () => {
  it('accepts same-origin relative paths with query strings', () => {
    expect(safeNext('/accept-invitation?token=abc')).toBe(
      '/accept-invitation?token=abc',
    );
    expect(safeNext('/profile')).toBe('/profile');
  });

  it.each([
    'https://evil.example',
    '//evil.example',
    '/\\evil.example',
    'javascript:alert(1)',
    'profile',
    '/ok\nX-Injected: 1',
    '',
  ])('rejects %j', (value) => {
    expect(safeNext(value)).toBe('/clinics');
  });

  it('falls back when missing and builds next links', () => {
    expect(safeNext(null)).toBe('/clinics');
    expect(safeNext(undefined, '/x')).toBe('/x');
    expect(withNext('/sign-in', '/a?b=1')).toBe('/sign-in?next=%2Fa%3Fb%3D1');
  });
});
