import type { ClinicRole } from '@dentsupply/db';
import type { IdentityRequest } from '../../identity/http/identity-context.js';

/** The caller's membership in the clinic named by the `:clinicId` route param. */
export interface ClinicMembershipContext {
  membershipId: string;
  clinicId: string;
  userId: string;
  role: ClinicRole;
}

export type ClinicRequest = IdentityRequest & {
  clinicMembership?: ClinicMembershipContext;
};

export const CLINIC_ROLES_KEY = 'CLINIC_ROLES';
