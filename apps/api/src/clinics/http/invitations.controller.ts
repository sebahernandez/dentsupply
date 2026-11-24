import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AllowAnonymous } from '@thallesp/nestjs-better-auth';
import type { ClinicRole } from '@dentsupply/db';
import { RequireAccountType } from '../../identity/http/account-type.guard.js';
import {
  CurrentIdentity,
  type AuthenticatedIdentity,
} from '../../identity/http/identity-context.js';
import { uuidSchema } from '../../identity/http/schemas.js';
import { InvitationsService } from '../application/invitations.service.js';
import { ClinicAccess, CurrentMembership } from './clinic-context.js';
import type { ClinicMembershipContext } from './clinic-request.js';
import { inviteSchema, invitationTokenSchema } from './schemas.js';

/** HU-013: what a SUPPLIER account is told when it opens a clinic invitation. */
const CLINIC_INVITATION_SUPPLIER_MESSAGE =
  'Solo las cuentas de profesional pueden unirse a una clínica.';

/** ADMIN-only invitation management inside a clinic. */
@ApiTags('invitations')
@Controller('clinics/:clinicId/invitations')
@RequireAccountType('PROFESSIONAL')
export class ClinicInvitationsController {
  constructor(
    @Inject(InvitationsService)
    private readonly invitations: InvitationsService,
  ) {}

  @Get()
  @ClinicAccess('ADMIN')
  async list(@CurrentMembership() membership: ClinicMembershipContext) {
    return { invitations: await this.invitations.list(membership.clinicId) };
  }

  /** Same 202 response whether or not an account exists for the email. */
  @Post()
  @ClinicAccess('ADMIN')
  @HttpCode(HttpStatus.ACCEPTED)
  async invite(
    @CurrentMembership() membership: ClinicMembershipContext,
    @Body({ schema: inviteSchema }) body: { email: string; role: ClinicRole },
  ) {
    return {
      invitation: await this.invitations.invite(
        membership.userId,
        membership.clinicId,
        body,
      ),
    };
  }

  @Post(':invitationId/resend')
  @ClinicAccess('ADMIN')
  @HttpCode(HttpStatus.ACCEPTED)
  async resend(
    @CurrentMembership() membership: ClinicMembershipContext,
    @Param('invitationId', { schema: uuidSchema }) invitationId: string,
  ) {
    return {
      invitation: await this.invitations.resend(
        membership.userId,
        membership.clinicId,
        invitationId,
      ),
    };
  }

  @Post(':invitationId/revoke')
  @ClinicAccess('ADMIN')
  @HttpCode(HttpStatus.NO_CONTENT)
  async revoke(
    @CurrentMembership() membership: ClinicMembershipContext,
    @Param('invitationId', { schema: uuidSchema }) invitationId: string,
  ): Promise<void> {
    await this.invitations.revoke(
      membership.userId,
      membership.clinicId,
      invitationId,
    );
  }
}

/** The recipient's side: the single-use link is the credential. */
@ApiTags('invitations')
@Controller('invitations')
export class InvitationLinksController {
  constructor(
    @Inject(InvitationsService)
    private readonly invitations: InvitationsService,
  ) {}

  /** Public. Reveals only validity, clinic name and role. POST keeps the token out of URLs and logs. */
  @Post('lookup')
  @AllowAnonymous()
  @HttpCode(HttpStatus.OK)
  async lookup(
    @Body({ schema: invitationTokenSchema }) body: { token: string },
  ) {
    return this.invitations.lookup(body.token);
  }

  @Post('accept')
  @RequireAccountType('PROFESSIONAL', CLINIC_INVITATION_SUPPLIER_MESSAGE)
  @HttpCode(HttpStatus.OK)
  async accept(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body({ schema: invitationTokenSchema }) body: { token: string },
  ) {
    return this.invitations.accept(identity, body.token);
  }

  @Post('reject')
  @RequireAccountType('PROFESSIONAL', CLINIC_INVITATION_SUPPLIER_MESSAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  async reject(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body({ schema: invitationTokenSchema }) body: { token: string },
  ): Promise<void> {
    await this.invitations.reject(identity, body.token);
  }
}
