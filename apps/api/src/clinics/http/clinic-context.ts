import {
  applyDecorators,
  createParamDecorator,
  SetMetadata,
  UseGuards,
  type ExecutionContext,
} from '@nestjs/common';
import type { ClinicRole } from '@dentsupply/db';
import { ClinicMembershipGuard } from './clinic-membership.guard.js';
import {
  CLINIC_ROLES_KEY,
  type ClinicMembershipContext,
  type ClinicRequest,
} from './clinic-request.js';

/**
 * Requires the caller to be a member of `:clinicId`, optionally with one of
 * the given roles. Outsiders get a 404 identical to a nonexistent clinic;
 * members with an insufficient role get a 403.
 */
export const ClinicAccess = (...roles: ClinicRole[]) =>
  applyDecorators(
    SetMetadata(CLINIC_ROLES_KEY, roles),
    UseGuards(ClinicMembershipGuard),
  );

export const CurrentMembership = createParamDecorator(
  (_data: unknown, context: ExecutionContext): ClinicMembershipContext => {
    const request = context.switchToHttp().getRequest<ClinicRequest>();
    if (!request.clinicMembership) {
      throw new Error('CurrentMembership used without @ClinicAccess()');
    }
    return request.clinicMembership;
  },
);
