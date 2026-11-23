import {
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { ClinicRole } from '@dentsupply/db';
import { apiError } from '../../identity/http/api-error.js';
import { ClinicAccessService } from '../application/clinic-access.service.js';
import { CLINIC_ROLES_KEY, type ClinicRequest } from './clinic-request.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Per-request clinic authorization (HU-012..HU-015). The role is read from
 * the database on every request, so a removal or demotion is effective on the
 * very next call. Runs after the global IdentityGuard.
 */
@Injectable()
export class ClinicMembershipGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(ClinicAccessService) private readonly access: ClinicAccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<ClinicRequest & { params: Record<string, string> }>();
    const identity = request.identity;
    const clinicId = request.params.clinicId;
    // Unknown clinic, malformed id and "not a member" are one and the same.
    if (!identity || !clinicId || !UUID.test(clinicId)) {
      throw new NotFoundException();
    }
    const membership = await this.access.findMembership(
      clinicId,
      identity.user.id,
    );
    if (!membership) throw new NotFoundException();

    const roles =
      this.reflector.getAllAndOverride<ClinicRole[]>(CLINIC_ROLES_KEY, [
        context.getHandler(),
        context.getClass(),
      ]) ?? [];
    if (roles.length > 0 && !roles.includes(membership.role)) {
      throw apiError(
        HttpStatus.FORBIDDEN,
        'CLINIC_ADMIN_REQUIRED',
        'Esta acción requiere el rol de administrador de la clínica.',
      );
    }
    request.clinicMembership = membership;
    return true;
  }
}
