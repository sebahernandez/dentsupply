import {
  applyDecorators,
  type CanActivate,
  createParamDecorator,
  type ExecutionContext,
  Inject,
  Injectable,
  NotFoundException,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RequireAccountType } from '../../identity/http/account-type.guard.js';
import {
  permissionDenied,
  subscriptionRequired,
  SupplierAccessService,
} from '../application/supplier-access.service.js';
import { can, type SupplierPermission } from '../domain/supplier-policy.js';
import {
  SUPPLIER_ACCESS_KEY,
  type SupplierMembershipContext,
  type SupplierRequest,
} from './supplier-request.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface SupplierAccessOptions {
  permission: SupplierPermission;
  /**
   * Whether a subscription in force is required (default true). Only the
   * subscription status endpoint turns it off (HU-040).
   */
  requireSubscription?: boolean;
}

/**
 * Supplier panel route: a SUPPLIER account that is a member of
 * `:supplierId` with a role that grants `permission` (HU-041) and, unless
 * disabled, with a subscription in force (HU-040). Outsiders get a 404
 * identical to a nonexistent supplier; members with an insufficient role 403.
 */
export const SupplierAccess = (options: SupplierAccessOptions) =>
  applyDecorators(
    RequireAccountType('SUPPLIER'),
    SetMetadata(SUPPLIER_ACCESS_KEY, options),
    UseGuards(SupplierAccessGuard),
  );

export const CurrentSupplierMembership = createParamDecorator(
  (_data: unknown, context: ExecutionContext): SupplierMembershipContext => {
    const request = context.switchToHttp().getRequest<SupplierRequest>();
    if (!request.supplierMembership) {
      throw new Error(
        'CurrentSupplierMembership used without @SupplierAccess()',
      );
    }
    return request.supplierMembership;
  },
);

/**
 * Per-request supplier authorization. The role and the subscription are read
 * from the database on every request, so a removal, a demotion or an expiry
 * applies from the very next call. Runs after the global IdentityGuard.
 */
@Injectable()
export class SupplierAccessGuard implements CanActivate {
  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(SupplierAccessService)
    private readonly access: SupplierAccessService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<SupplierRequest & { params: Record<string, string> }>();
    const identity = request.identity;
    const supplierId = request.params.supplierId;
    // Unknown supplier, malformed id and "not a member" are one and the same.
    if (!identity || !supplierId || !UUID.test(supplierId)) {
      throw new NotFoundException();
    }
    const membership = await this.access.findMembership(
      supplierId,
      identity.user.id,
    );
    if (!membership) throw new NotFoundException();

    const options = this.reflector.getAllAndOverride<SupplierAccessOptions>(
      SUPPLIER_ACCESS_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!can(membership.role, options.permission)) throw permissionDenied();
    if (options.requireSubscription !== false) {
      const status = await this.access.subscription(supplierId);
      if (status.state !== 'ACTIVE') throw subscriptionRequired();
    }
    request.supplierMembership = membership;
    return true;
  }
}
