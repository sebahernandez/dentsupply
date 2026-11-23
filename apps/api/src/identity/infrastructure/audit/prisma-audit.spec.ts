import { describe, expect, it } from 'vitest';
import { sanitizeAuditMetadata } from './prisma-audit.js';

describe('sanitizeAuditMetadata', () => {
  it('drops keys that can carry secrets, at any depth', () => {
    const clean = sanitizeAuditMetadata({
      password: 'hunter2hunter2',
      newPassword: 'x',
      token: 'abc',
      resetToken: 'abc',
      idToken: 'jwt',
      accessToken: 'abc',
      secret: 's',
      cookie: 'c',
      authorization: 'Bearer x',
      verificationUrl: 'http://x/verify?token=abc',
      resetLink: 'http://x',
      nested: { password: 'p', safe: 'ok', deeper: { token: 't', keep: 1 } },
      reason: 'email_not_verified',
      count: 2,
      ok: true,
    });

    expect(clean).toEqual({
      nested: { safe: 'ok', deeper: { keep: 1 } },
      reason: 'email_not_verified',
      count: 2,
      ok: true,
    });
    expect(JSON.stringify(clean)).not.toMatch(/hunter2|abc|jwt|Bearer/);
  });

  it('bounds the size of values', () => {
    const clean = sanitizeAuditMetadata({ note: 'a'.repeat(5000) });
    expect((clean.note as string).length).toBe(200);
  });

  it('accepts missing metadata', () => {
    expect(sanitizeAuditMetadata(undefined)).toEqual({});
  });
});
