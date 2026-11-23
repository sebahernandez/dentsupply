import type { ClinicRole } from '@dentsupply/db';

/**
 * Clinic authorization rules, kept free of I/O so they can be unit tested.
 * Roles are always evaluated per clinic and per request, never cached in the
 * session (HU-014).
 */

/** Only an ADMIN manages the clinic: edit, invite, assign roles, remove. */
export function canManageClinic(role: ClinicRole): boolean {
  return role === 'ADMIN';
}

/**
 * True when changing a member's role (`nextRole`) or removing them
 * (`nextRole === null`) would leave the clinic without any ADMIN.
 * `adminCount` is the number of ADMINs before the change.
 */
export function wouldLeaveNoAdmin(input: {
  adminCount: number;
  currentRole: ClinicRole;
  nextRole: ClinicRole | null;
}): boolean {
  const losesAdmin =
    input.currentRole === 'ADMIN' && input.nextRole !== 'ADMIN';
  return losesAdmin && input.adminCount - 1 < 1;
}

export type InvitationView = 'PENDING' | 'REJECTED' | 'REVOKED' | 'EXPIRED';

/** An unanswered invitation past its expiry is reported as EXPIRED. */
export function invitationView(
  status: 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'REVOKED',
  expiresAt: Date,
  now: Date,
): InvitationView | 'ACCEPTED' {
  if (status === 'PENDING' && expiresAt.getTime() <= now.getTime()) {
    return 'EXPIRED';
  }
  return status;
}
