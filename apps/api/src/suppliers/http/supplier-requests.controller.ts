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
import { RequireAccountType } from '../../identity/http/account-type.guard.js';
import {
  CurrentIdentity,
  type AuthenticatedIdentity,
} from '../../identity/http/identity-context.js';
import { uuidSchema } from '../../identity/http/schemas.js';
import { SupplierPanelService } from '../application/supplier-panel.service.js';
import { SupplierRequestsService } from '../application/supplier-requests.service.js';
import { supplierRequestSchema, type SupplierRequestInput } from './schemas.js';

/** HU-038: the requester's side. SUPPLIER accounts only (403 for others). */
@ApiTags('suppliers')
@Controller('supplier-requests')
@RequireAccountType('SUPPLIER')
export class SupplierRequestsController {
  constructor(
    @Inject(SupplierRequestsService)
    private readonly requests: SupplierRequestsService,
  ) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  async submit(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body({ schema: supplierRequestSchema }) body: SupplierRequestInput,
  ) {
    return { request: await this.requests.submit(identity, body) };
  }

  /** The caller's latest request, or null. */
  @Get('mine')
  async mine(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return { request: await this.requests.mine(identity.user.id) };
  }

  /** Cancels the caller's own PENDING request. */
  @Post(':requestId/cancel')
  @HttpCode(HttpStatus.OK)
  async cancel(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('requestId', { schema: uuidSchema }) requestId: string,
  ) {
    return { request: await this.requests.cancel(identity.user.id, requestId) };
  }
}

/** The supplier the caller belongs to (a SUPPLIER account has at most one). */
@ApiTags('suppliers')
@Controller('me/supplier')
@RequireAccountType('SUPPLIER')
export class MeSupplierController {
  constructor(
    @Inject(SupplierPanelService) private readonly panel: SupplierPanelService,
  ) {}

  @Get()
  async mine(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return { supplier: await this.panel.mine(identity.user.id) };
  }
}
