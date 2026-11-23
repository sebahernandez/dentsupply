import { describe, expect, it } from 'vitest';
import {
  RECENT_GOOGLE_AUTH_MS,
  SESSION_ABSOLUTE_MAX_MS,
  SESSION_IDLE_EXPIRY_SECONDS,
  SESSION_REFRESH_AGE_SECONDS,
  isPastAbsoluteLifetime,
} from './session-policy.js';

describe('session policy (HU-009)', () => {
  it('uses the approved lifetimes', () => {
    expect(SESSION_IDLE_EXPIRY_SECONDS).toBe(7 * 24 * 3600);
    expect(SESSION_REFRESH_AGE_SECONDS).toBe(24 * 3600);
    expect(SESSION_ABSOLUTE_MAX_MS).toBe(30 * 24 * 3600 * 1000);
    expect(RECENT_GOOGLE_AUTH_MS).toBe(5 * 60 * 1000);
  });

  it('rejects sessions created 30 days ago or more', () => {
    const now = Date.UTC(2026, 10, 23);
    const daysAgo = (days: number) => now - days * 24 * 3600 * 1000;
    expect(isPastAbsoluteLifetime(daysAgo(29.99), now)).toBe(false);
    expect(isPastAbsoluteLifetime(daysAgo(30), now)).toBe(true);
    expect(isPastAbsoluteLifetime(new Date(daysAgo(45)), now)).toBe(true);
  });
});
