import { describe, expect, it } from 'vitest';
import { isProfileComplete, rejectProfileUpdate } from './account-type.js';

describe('isProfileComplete', () => {
  it('un proveedor está completo sin especialidad', () => {
    expect(isProfileComplete('SUPPLIER', null)).toBe(true);
  });
  it('un profesional necesita su especialidad', () => {
    expect(isProfileComplete('PROFESSIONAL', null)).toBe(false);
    expect(isProfileComplete('PROFESSIONAL', 'OTHER')).toBe(true);
  });
  it('sin tipo elegido la cuenta está incompleta', () => {
    expect(isProfileComplete(null, null)).toBe(false);
  });
});

describe('rejectProfileUpdate', () => {
  const none = { accountType: null, specialty: null } as const;

  it('permite elegir PROFESSIONAL con especialidad una sola vez', () => {
    expect(
      rejectProfileUpdate(none, {
        accountType: 'PROFESSIONAL',
        specialty: 'OTHER',
      }),
    ).toBeNull();
  });
  it('exige la especialidad al elegir PROFESSIONAL', () => {
    expect(
      rejectProfileUpdate(none, { accountType: 'PROFESSIONAL' }),
    ).toMatchObject({ code: 'SPECIALTY_REQUIRED' });
  });
  it('permite elegir SUPPLIER sin especialidad y la rechaza con ella', () => {
    expect(rejectProfileUpdate(none, { accountType: 'SUPPLIER' })).toBeNull();
    expect(
      rejectProfileUpdate(none, {
        accountType: 'SUPPLIER',
        specialty: 'OTHER',
      }),
    ).toMatchObject({ code: 'SPECIALTY_NOT_ALLOWED' });
  });
  it('rechaza una especialidad sin tipo de cuenta', () => {
    expect(rejectProfileUpdate(none, { specialty: 'OTHER' })).toMatchObject({
      code: 'ACCOUNT_TYPE_REQUIRED',
    });
  });
  it('el tipo es inmutable: otro tipo se rechaza, el mismo es un no-op', () => {
    const professional = {
      accountType: 'PROFESSIONAL',
      specialty: 'OTHER',
    } as const;
    expect(
      rejectProfileUpdate(professional, { accountType: 'SUPPLIER' }),
    ).toEqual({ code: 'ACCOUNT_TYPE_IMMUTABLE' });
    expect(
      rejectProfileUpdate(professional, { accountType: 'PROFESSIONAL' }),
    ).toBeNull();
    expect(
      rejectProfileUpdate(professional, { specialty: 'ENDODONTICS' }),
    ).toBeNull();
  });
  it('un proveedor nunca recibe especialidad', () => {
    expect(
      rejectProfileUpdate(
        { accountType: 'SUPPLIER', specialty: null },
        { specialty: 'OTHER' },
      ),
    ).toMatchObject({ code: 'SPECIALTY_NOT_ALLOWED' });
  });
});
