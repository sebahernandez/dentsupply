import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AllowAnonymous } from '@thallesp/nestjs-better-auth';
import { RequireAccountType } from '../../identity/http/account-type.guard.js';
import {
  CurrentIdentity,
  type AuthenticatedIdentity,
} from '../../identity/http/identity-context.js';
import { SupplierInvitationsService } from '../application/supplier-invitations.service.js';
import { invitationTokenSchema } from './schemas.js';

/** HU-041: what a PROFESSIONAL account is told when it opens a supplier invitation. */
const PROFESSIONAL_MESSAGE =
  'Solo las cuentas de proveedor pueden unirse a un proveedor.';

/** The recipient's side: the single-use link is the credential. */
@ApiTags('suppliers')
@Controller('supplier-invitations')
export class SupplierInvitationLinksController {
  constructor(
    @Inject(SupplierInvitationsService)
    private readonly invitations: SupplierInvitationsService,
  ) {}

  /** Public. Reveals only validity, supplier name and role. POST keeps the token out of URLs and logs. */
  @Post('lookup')
  @AllowAnonymous()
  @HttpCode(HttpStatus.OK)
  async lookup(
    @Body({ schema: invitationTokenSchema }) body: { token: string },
  ) {
    return this.invitations.lookup(body.token);
  }

  @Post('accept')
  @RequireAccountType('SUPPLIER', PROFESSIONAL_MESSAGE)
  @HttpCode(HttpStatus.OK)
  async accept(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body({ schema: invitationTokenSchema }) body: { token: string },
  ) {
    return this.invitations.accept(identity, body.token);
  }

  @Post('reject')
  @RequireAccountType('SUPPLIER', PROFESSIONAL_MESSAGE)
  @HttpCode(HttpStatus.NO_CONTENT)
  async reject(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body({ schema: invitationTokenSchema }) body: { token: string },
  ): Promise<void> {
    await this.invitations.reject(identity, body.token);
  }
}
