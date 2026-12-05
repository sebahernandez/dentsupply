import {
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  CurrentIdentity,
  type AuthenticatedIdentity,
} from '../../identity/http/identity-context.js';
import { uuidSchema } from '../../identity/http/schemas.js';
import {
  CurrentSupplierMembership,
  SupplierAccess,
} from '../../suppliers/http/supplier-access.guard.js';
import type { SupplierMembershipContext } from '../../suppliers/http/supplier-request.js';
import { SupplierIntegrationsService } from '../application/supplier-integrations.service.js';

/**
 * Health and operation of the supplier's private integrations (HU-054). Reads
 * are open to every role with a subscription in force; reconnect and "sync
 * now" are OWNER/MANAGER only. Another supplier's integration is a 404.
 */
@ApiTags('suppliers')
@Controller('suppliers/:supplierId/integrations')
export class SupplierIntegrationsController {
  constructor(
    @Inject(SupplierIntegrationsService)
    private readonly integrations: SupplierIntegrationsService,
  ) {}

  @Get()
  @SupplierAccess({ permission: 'integrations.view' })
  async list(
    @CurrentSupplierMembership() membership: SupplierMembershipContext,
  ) {
    return {
      integrations: await this.integrations.list(membership.supplierId),
    };
  }

  @Get(':sourceId')
  @SupplierAccess({ permission: 'integrations.view' })
  async detail(
    @CurrentSupplierMembership() membership: SupplierMembershipContext,
    @Param('sourceId', { schema: uuidSchema }) sourceId: string,
  ) {
    return this.integrations.detail(membership.supplierId, sourceId);
  }

  /** Restarts the authorization flow on the same source. */
  @Post(':sourceId/reconnect')
  @SupplierAccess({ permission: 'integrations.connect' })
  @HttpCode(HttpStatus.OK)
  async reconnect(
    @CurrentSupplierMembership() membership: SupplierMembershipContext,
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('sourceId', { schema: uuidSchema }) sourceId: string,
  ) {
    return this.integrations.reconnect({
      supplierId: membership.supplierId,
      sourceId,
      userId: membership.userId,
      sessionId: identity.session.id,
    });
  }

  /** "Sync now": one per source per hour. */
  @Post(':sourceId/sync')
  @SupplierAccess({ permission: 'integrations.sync' })
  @HttpCode(HttpStatus.ACCEPTED)
  async sync(
    @CurrentSupplierMembership() membership: SupplierMembershipContext,
    @Param('sourceId', { schema: uuidSchema }) sourceId: string,
  ) {
    return this.integrations.syncNow({
      supplierId: membership.supplierId,
      sourceId,
      userId: membership.userId,
    });
  }
}
