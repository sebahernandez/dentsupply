import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { SupplierRole } from '@dentsupply/db';
import { uuidSchema } from '../../identity/http/schemas.js';
import { SupplierInvitationsService } from '../application/supplier-invitations.service.js';
import { SupplierMembersService } from '../application/supplier-members.service.js';
import { SupplierPanelService } from '../application/supplier-panel.service.js';
import {
  CurrentSupplierMembership,
  SupplierAccess,
} from './supplier-access.guard.js';
import { changeRoleSchema, inviteSchema } from './schemas.js';
import type { SupplierMembershipContext } from './supplier-request.js';

/**
 * The supplier panel API (HU-040, HU-041). Every `:supplierId` route is
 * authorized per request by SupplierAccessGuard: outsiders get the same 404 as
 * a nonexistent supplier; the role decides the rest (see the permission
 * matrix in the domain); without a subscription in force only the
 * subscription status answers.
 */
@ApiTags('suppliers')
@Controller('suppliers/:supplierId')
export class SupplierPanelController {
  constructor(
    @Inject(SupplierPanelService) private readonly panel: SupplierPanelService,
    @Inject(SupplierMembersService)
    private readonly members: SupplierMembersService,
    @Inject(SupplierInvitationsService)
    private readonly invitations: SupplierInvitationsService,
  ) {}

  @Get('subscription')
  @SupplierAccess({
    permission: 'subscription.status',
    requireSubscription: false,
  })
  async subscription(
    @CurrentSupplierMembership() membership: SupplierMembershipContext,
  ) {
    return this.panel.subscription(membership);
  }

  @Get('overview')
  @SupplierAccess({ permission: 'panel.view' })
  async overview(
    @CurrentSupplierMembership() membership: SupplierMembershipContext,
  ) {
    return this.panel.overview(membership);
  }

  @Get('sources')
  @SupplierAccess({ permission: 'integrations.view' })
  async sources(
    @CurrentSupplierMembership() membership: SupplierMembershipContext,
  ) {
    return { sources: await this.panel.sources(membership.supplierId) };
  }

  /**
   * The integrations that can be disconnected: it works without a subscription
   * in force (the list behind `sources` is gated), so a supplier whose
   * subscription ended can still find and revoke what it connected.
   */
  @Get('integrations/connected')
  @SupplierAccess({
    permission: 'integrations.disconnect',
    requireSubscription: false,
  })
  async connectedIntegrations(
    @CurrentSupplierMembership() membership: SupplierMembershipContext,
  ) {
    return {
      sources: await this.panel.connectedIntegrations(membership.supplierId),
    };
  }

  @Post('sources/:sourceId/disconnect')
  // Works without a subscription in force: revoking credentials is never blocked.
  @SupplierAccess({
    permission: 'integrations.disconnect',
    requireSubscription: false,
  })
  @HttpCode(HttpStatus.OK)
  async disconnect(
    @CurrentSupplierMembership() membership: SupplierMembershipContext,
    @Param('sourceId', { schema: uuidSchema }) sourceId: string,
  ) {
    return this.panel.disconnect(
      membership.userId,
      membership.supplierId,
      sourceId,
    );
  }

  @Get('members')
  @SupplierAccess({ permission: 'members.view' })
  async listMembers(
    @CurrentSupplierMembership() membership: SupplierMembershipContext,
  ) {
    return { members: await this.members.list(membership.supplierId) };
  }

  @Patch('members/:memberId')
  @SupplierAccess({ permission: 'members.manage' })
  async changeRole(
    @CurrentSupplierMembership() membership: SupplierMembershipContext,
    @Param('memberId', { schema: uuidSchema }) memberId: string,
    @Body({ schema: changeRoleSchema }) body: { role: SupplierRole },
  ) {
    return {
      member: await this.members.changeRole(
        membership.userId,
        membership.supplierId,
        memberId,
        body.role,
      ),
    };
  }

  @Delete('members/:memberId')
  @SupplierAccess({ permission: 'members.manage' })
  @HttpCode(HttpStatus.NO_CONTENT)
  async removeMember(
    @CurrentSupplierMembership() membership: SupplierMembershipContext,
    @Param('memberId', { schema: uuidSchema }) memberId: string,
  ): Promise<void> {
    await this.members.remove(
      membership.userId,
      membership.supplierId,
      memberId,
    );
  }

  /** Any member may leave (the sole OWNER cannot), even without a subscription. */
  @Post('leave')
  @SupplierAccess({ permission: 'panel.view', requireSubscription: false })
  @HttpCode(HttpStatus.NO_CONTENT)
  async leave(
    @CurrentSupplierMembership() membership: SupplierMembershipContext,
  ): Promise<void> {
    await this.members.leave(membership.userId, membership.supplierId);
  }

  @Get('invitations')
  @SupplierAccess({ permission: 'invitations.manage' })
  async listInvitations(
    @CurrentSupplierMembership() membership: SupplierMembershipContext,
  ) {
    return { invitations: await this.invitations.list(membership.supplierId) };
  }

  /** Same 202 response whether or not an account exists for the email. */
  @Post('invitations')
  @SupplierAccess({ permission: 'invitations.manage' })
  @HttpCode(HttpStatus.ACCEPTED)
  async invite(
    @CurrentSupplierMembership() membership: SupplierMembershipContext,
    @Body({ schema: inviteSchema }) body: { email: string; role: SupplierRole },
  ) {
    return {
      invitation: await this.invitations.invite(
        membership.userId,
        membership.supplierId,
        body,
      ),
    };
  }

  @Post('invitations/:invitationId/resend')
  @SupplierAccess({ permission: 'invitations.manage' })
  @HttpCode(HttpStatus.ACCEPTED)
  async resend(
    @CurrentSupplierMembership() membership: SupplierMembershipContext,
    @Param('invitationId', { schema: uuidSchema }) invitationId: string,
  ) {
    return {
      invitation: await this.invitations.resend(
        membership.userId,
        membership.supplierId,
        invitationId,
      ),
    };
  }

  @Post('invitations/:invitationId/revoke')
  @SupplierAccess({ permission: 'invitations.manage' })
  @HttpCode(HttpStatus.NO_CONTENT)
  async revoke(
    @CurrentSupplierMembership() membership: SupplierMembershipContext,
    @Param('invitationId', { schema: uuidSchema }) invitationId: string,
  ): Promise<void> {
    await this.invitations.revoke(
      membership.userId,
      membership.supplierId,
      invitationId,
    );
  }
}
