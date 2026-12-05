import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { SupplierRequestStatus } from '@dentsupply/db';
import { RequirePlatformRole } from '../../catalog-review/platform-role.guard.js';
import {
  CurrentIdentity,
  type AuthenticatedIdentity,
} from '../../identity/http/identity-context.js';
import { uuidSchema } from '../../identity/http/schemas.js';
import { SubscriptionsService } from '../application/subscriptions.service.js';
import { SupplierApprovalService } from '../application/supplier-approval.service.js';
import {
  approveRequestSchema,
  queueQuerySchema,
  rejectRequestSchema,
  subscriptionPeriodSchema,
  type SubscriptionPeriodInput,
} from './schemas.js';

/**
 * Staff routes (HU-039, HU-040). The PLATFORM_ADMIN role is read from the
 * database on every request; anyone without it gets a 404 identical to a
 * nonexistent route, so nothing reveals that a queue exists.
 */
@ApiTags('platform')
@Controller('platform')
@RequirePlatformRole('PLATFORM_ADMIN')
export class PlatformSuppliersController {
  constructor(
    @Inject(SupplierApprovalService)
    private readonly approval: SupplierApprovalService,
    @Inject(SubscriptionsService)
    private readonly subscriptions: SubscriptionsService,
  ) {}

  /** The queue, oldest first (PENDING unless `?status=` says otherwise). */
  @Get('supplier-requests')
  async queue(
    @Query({ schema: queueQuerySchema })
    query: {
      status?: SupplierRequestStatus | 'ALL';
    },
  ) {
    return { requests: await this.approval.queue(query.status) };
  }

  @Post('supplier-requests/:requestId/approve')
  @HttpCode(HttpStatus.OK)
  async approve(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('requestId', { schema: uuidSchema }) requestId: string,
    @Body({ schema: approveRequestSchema }) body: { note?: string },
  ) {
    return {
      request: await this.approval.approve(
        identity.user.id,
        requestId,
        body.note,
      ),
    };
  }

  @Post('supplier-requests/:requestId/reject')
  @HttpCode(HttpStatus.OK)
  async reject(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('requestId', { schema: uuidSchema }) requestId: string,
    @Body({ schema: rejectRequestSchema }) body: { reason: string },
  ) {
    return {
      request: await this.approval.reject(
        identity.user.id,
        requestId,
        body.reason,
      ),
    };
  }

  @Get('suppliers')
  async suppliers() {
    return { suppliers: await this.subscriptions.listSuppliers() };
  }

  @Get('suppliers/:supplierId/subscription')
  async subscription(
    @Param('supplierId', { schema: uuidSchema }) supplierId: string,
  ) {
    return this.subscriptions.history(supplierId);
  }

  @Post('suppliers/:supplierId/subscription-periods')
  @HttpCode(HttpStatus.CREATED)
  async registerPeriod(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('supplierId', { schema: uuidSchema }) supplierId: string,
    @Body({ schema: subscriptionPeriodSchema }) body: SubscriptionPeriodInput,
  ) {
    return this.subscriptions.register(identity.user.id, supplierId, body);
  }
}
