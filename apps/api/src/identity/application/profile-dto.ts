import type { AccountType, Specialty } from '@dentsupply/db';
import { isProfileComplete } from '../domain/account-type.js';
import { SPECIALTY_LABELS } from '../domain/specialty.js';

export interface ProfileDto {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  /** Null until the account chooses its type (accounts created with Google). */
  accountType: AccountType | null;
  specialty: Specialty | null;
  specialtyLabel: string | null;
  /**
   * False until the account type is chosen and, for a PROFESSIONAL, the dental
   * specialty is set (accounts created with Google).
   */
  profileComplete: boolean;
  hasPassword: boolean;
  googleLinked: boolean;
}

export interface UserWithAccounts {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  accountType: AccountType | null;
  specialty: Specialty | null;
  accounts: Array<{ providerId: string; password: string | null }>;
}

export function toProfileDto(user: UserWithAccounts): ProfileDto {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    emailVerified: user.emailVerified,
    accountType: user.accountType,
    specialty: user.specialty,
    specialtyLabel: user.specialty ? SPECIALTY_LABELS[user.specialty] : null,
    profileComplete: isProfileComplete(user.accountType, user.specialty),
    hasPassword: user.accounts.some(
      (account) => account.providerId === 'credential' && !!account.password,
    ),
    googleLinked: user.accounts.some(
      (account) => account.providerId === 'google',
    ),
  };
}
