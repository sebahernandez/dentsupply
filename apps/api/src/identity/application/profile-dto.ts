import type { Specialty } from '@dentsupply/db';
import { SPECIALTY_LABELS } from '../domain/specialty.js';

export interface ProfileDto {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  specialty: Specialty | null;
  specialtyLabel: string | null;
  /** False until the dental specialty is set (accounts created with Google). */
  profileComplete: boolean;
  hasPassword: boolean;
  googleLinked: boolean;
}

export interface UserWithAccounts {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  specialty: Specialty | null;
  accounts: Array<{ providerId: string; password: string | null }>;
}

export function toProfileDto(user: UserWithAccounts): ProfileDto {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    emailVerified: user.emailVerified,
    specialty: user.specialty,
    specialtyLabel: user.specialty ? SPECIALTY_LABELS[user.specialty] : null,
    profileComplete: user.specialty !== null,
    hasPassword: user.accounts.some(
      (account) => account.providerId === 'credential' && !!account.password,
    ),
    googleLinked: user.accounts.some(
      (account) => account.providerId === 'google',
    ),
  };
}
