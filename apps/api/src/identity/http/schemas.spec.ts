import { describe, expect, it } from 'vitest';
import {
  emailChangeSchema,
  emailSchema,
  passwordSchema,
  registerSchema,
  updateProfileSchema,
} from './schemas.js';
import { validationException } from './validation.js';

describe('request schemas', () => {
  it('normalizes emails: trim + lowercase', () => {
    expect(emailSchema.parse('  Dra.Rojas@Example.COM ')).toBe(
      'dra.rojas@example.com',
    );
    expect(emailSchema.safeParse('nope').success).toBe(false);
    expect(emailSchema.safeParse(42).success).toBe(false);
  });

  it('enforces the password length policy and nothing else (12..128)', () => {
    expect(passwordSchema.safeParse('a'.repeat(11)).success).toBe(false);
    expect(passwordSchema.safeParse('a'.repeat(12)).success).toBe(true);
    expect(passwordSchema.safeParse('a'.repeat(128)).success).toBe(true);
    expect(passwordSchema.safeParse('a'.repeat(129)).success).toBe(false);
    // No composition rules: spaces only, lowercase only.
    expect(passwordSchema.safeParse(' '.repeat(12)).success).toBe(true);
    expect(passwordSchema.safeParse('correct horse battery').success).toBe(
      true,
    );
  });

  it('requires a catalog specialty key at registration', () => {
    const base = {
      name: 'Camila',
      email: 'c@example.test',
      accountType: 'PROFESSIONAL',
      password: 'a'.repeat(12),
    };
    expect(
      registerSchema.safeParse({ ...base, specialty: 'OTHER' }).success,
    ).toBe(true);
    expect(
      registerSchema.safeParse({ ...base, specialty: 'Otra' }).success,
    ).toBe(false);
    expect(registerSchema.safeParse(base).success).toBe(false);
  });

  it('a SUPPLIER registers without a specialty and may not send one', () => {
    const base = {
      name: 'Marcela',
      email: 'm@example.test',
      accountType: 'SUPPLIER',
      password: 'a'.repeat(12),
    };
    expect(registerSchema.safeParse(base).success).toBe(true);
    expect(registerSchema.safeParse({ ...base, specialty: null }).success).toBe(
      true,
    );
    expect(
      registerSchema.safeParse({ ...base, specialty: 'OTHER' }).success,
    ).toBe(false);
    expect(
      registerSchema.safeParse({ ...base, accountType: 'X' }).success,
    ).toBe(false);
  });

  it('needs at least one profile field', () => {
    expect(updateProfileSchema.safeParse({}).success).toBe(false);
    expect(updateProfileSchema.safeParse({ name: 'X' }).success).toBe(true);
    expect(updateProfileSchema.safeParse({ name: '   ' }).success).toBe(false);
  });

  it('normalizes the new email of an email change', () => {
    expect(
      emailChangeSchema.parse({ newEmail: ' New@Example.TEST ' }).newEmail,
    ).toBe('new@example.test');
  });

  it('builds one error entry per field', () => {
    const result = registerSchema.safeParse({ email: 'x', password: 'short' });
    if (result.success) throw new Error('expected a validation failure');
    const error = validationException(result.error.issues);
    const body = error.getResponse() as { fields: Record<string, unknown[]> };
    expect(error.getStatus()).toBe(400);
    expect(Object.keys(body.fields).sort()).toEqual([
      'accountType',
      'email',
      'name',
      'password',
    ]);
  });
});
