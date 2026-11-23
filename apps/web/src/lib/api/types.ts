// Response shapes of the DentSupply API (apps/api). Dates travel as ISO strings.

export type SpecialtyKey = string;

export interface SpecialtyOption {
  key: SpecialtyKey;
  label: string;
}

export interface Profile {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  specialty: SpecialtyKey | null;
  specialtyLabel: string | null;
  profileComplete: boolean;
  hasPassword: boolean;
  googleLinked: boolean;
}

export interface SessionSummary {
  id: string;
  current: boolean;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
  ipAddress: string | null;
  userAgent: string | null;
}

export type ClinicRole = 'ADMIN' | 'MEMBER';

export interface Clinic {
  id: string;
  name: string;
  rut: string | null;
  createdAt: string;
}

export interface MyClinic extends Clinic {
  role: ClinicRole;
  joinedAt: string;
}

export interface Member {
  /** Membership id (not the user id). */
  id: string;
  name: string;
  email: string;
  specialty: SpecialtyKey | null;
  role: ClinicRole;
  joinedAt: string;
}

export type InvitationStatus = 'PENDING' | 'REJECTED' | 'REVOKED' | 'EXPIRED';

export interface Invitation {
  id: string;
  email: string;
  role: ClinicRole;
  status: InvitationStatus;
  expiresAt: string;
  createdAt: string;
}

export type InvitationLookup =
  { valid: true; clinicName: string; role: ClinicRole } | { valid: false };
