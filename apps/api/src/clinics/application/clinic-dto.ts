import type { ClinicRole, Specialty } from '@dentsupply/db';
import {
  invitationView,
  type InvitationView,
} from '../domain/clinic-policy.js';

/**
 * Response DTOs are explicit allowlists (HU-015): rows are mapped field by
 * field so a new column or relation can never leak into an API response.
 * The clinic panel exposes NO activity metrics of any kind.
 */

export interface ClinicDto {
  id: string;
  name: string;
  rut: string | null;
  createdAt: Date;
}

export interface MyClinicDto extends ClinicDto {
  role: ClinicRole;
  joinedAt: Date;
}

export interface MemberDto {
  /** Membership id (not the user id). */
  id: string;
  name: string;
  email: string;
  specialty: Specialty | null;
  role: ClinicRole;
  joinedAt: Date;
}

export interface InvitationDto {
  id: string;
  email: string;
  role: ClinicRole;
  status: InvitationView;
  expiresAt: Date;
  createdAt: Date;
}

export const toClinicDto = (row: {
  id: string;
  name: string;
  rut: string | null;
  createdAt: Date;
}): ClinicDto => ({
  id: row.id,
  name: row.name,
  rut: row.rut,
  createdAt: row.createdAt,
});

export const toMemberDto = (row: {
  id: string;
  role: ClinicRole;
  joinedAt: Date;
  user: { name: string; email: string; specialty: Specialty | null };
}): MemberDto => ({
  id: row.id,
  name: row.user.name,
  email: row.user.email,
  specialty: row.user.specialty,
  role: row.role,
  joinedAt: row.joinedAt,
});

export const toInvitationDto = (
  row: {
    id: string;
    email: string;
    role: ClinicRole;
    status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'REVOKED';
    expiresAt: Date;
    createdAt: Date;
  },
  now: Date,
): InvitationDto => ({
  id: row.id,
  email: row.email,
  role: row.role,
  status: invitationView(row.status, row.expiresAt, now) as InvitationView,
  expiresAt: row.expiresAt,
  createdAt: row.createdAt,
});
