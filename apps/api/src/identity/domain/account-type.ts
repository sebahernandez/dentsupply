import { AccountType } from '@dentsupply/db';
import type { Specialty } from './specialty.js';

export { AccountType };

export const ACCOUNT_TYPE_KEYS = ['PROFESSIONAL', 'SUPPLIER'] as const;

export const ACCOUNT_TYPE_LABELS: Readonly<Record<AccountType, string>> = {
  PROFESSIONAL: 'Profesional',
  SUPPLIER: 'Proveedor',
};

/**
 * A profile is complete when the account has chosen its type and, for a
 * PROFESSIONAL, its dental specialty. A SUPPLIER account has no specialty.
 */
export function isProfileComplete(
  accountType: AccountType | null,
  specialty: Specialty | null,
): boolean {
  if (accountType === 'SUPPLIER') return true;
  return accountType === 'PROFESSIONAL' && specialty !== null;
}

export interface ProfileUpdateInput {
  accountType?: AccountType;
  specialty?: Specialty;
}

export type ProfileUpdateRejection =
  /** The type is already set and the request names another one. */
  | { code: 'ACCOUNT_TYPE_IMMUTABLE' }
  /** A specialty was sent without a (valid) account type to attach it to. */
  | { code: 'ACCOUNT_TYPE_REQUIRED'; field: 'accountType' }
  | { code: 'SPECIALTY_REQUIRED'; field: 'specialty' }
  | { code: 'SPECIALTY_NOT_ALLOWED'; field: 'specialty' };

/**
 * Decides whether a profile update may change the account type or specialty
 * (HU-007 "Tipo de cuenta inmutable", HU-008). The type can be chosen exactly
 * once, together with the specialty when it is PROFESSIONAL; afterwards it
 * never changes and a SUPPLIER account never gets a specialty.
 */
export function rejectProfileUpdate(
  current: { accountType: AccountType | null; specialty: Specialty | null },
  input: ProfileUpdateInput,
): ProfileUpdateRejection | null {
  if (
    input.accountType !== undefined &&
    current.accountType !== null &&
    input.accountType !== current.accountType
  ) {
    return { code: 'ACCOUNT_TYPE_IMMUTABLE' };
  }
  const effective = current.accountType ?? input.accountType ?? null;
  if (input.specialty !== undefined && effective === null) {
    return { code: 'ACCOUNT_TYPE_REQUIRED', field: 'accountType' };
  }
  if (effective === 'SUPPLIER' && input.specialty !== undefined) {
    return { code: 'SPECIALTY_NOT_ALLOWED', field: 'specialty' };
  }
  if (
    effective === 'PROFESSIONAL' &&
    current.accountType === null &&
    input.specialty === undefined
  ) {
    // Choosing PROFESSIONAL and the specialty is one step.
    return { code: 'SPECIALTY_REQUIRED', field: 'specialty' };
  }
  return null;
}
