import {
  applyDecorators,
  type CanActivate,
  type ExecutionContext,
  Inject,
  Injectable,
  NotFoundException,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PlatformRoles } from '@dentsupply/catalog';
import type { PlatformRole } from '@dentsupply/db';
import type { IdentityRequest } from '../identity/http/identity-context.js';

export const PLATFORM_ROLE_KEY = 'PLATFORM_ROLE';

/**
 * Staff-only route (HU-029). The role is read from the database on every
 * request, so a revocation applies from the next call.
 *
 * Anyone without the role gets the same 404 a nonexistent route would give a
 * signed-in user (HU-015 style): a 403 would confirm that a review queue
 * exists. The role can only be granted by the server-side admin script.
 */
export const RequirePlatformRole = (role: PlatformRole) =>
  applyDecorators(
    SetMetadata(PLATFORM_ROLE_KEY, role),
    UseGuards(PlatformRoleGuard),
  );

@Injectable()
export class PlatformRoleGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(PlatformRoles) private readonly roles: PlatformRoles,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<IdentityRequest>();
    const required = this.reflector.getAllAndOverride<PlatformRole>(
      PLATFORM_ROLE_KEY,
      [context.getHandler(), context.getClass()],
    );
    const identity = request.identity;
    if (!required || !identity) throw new NotFoundException();
    if (!(await this.roles.has(identity.user.id, required))) {
      throw new NotFoundException();
    }
    return true;
  }
}
