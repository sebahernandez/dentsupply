import { Controller, Get, Inject, Param, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { readSupplierAnalytics } from '@dentsupply/catalog';
import type { PrismaClient } from '@dentsupply/db';
import { RequirePlatformRole } from '../../catalog-review/platform-role.guard.js';
import {
  CLOCK,
  type Clock,
} from '../../clinics/application/ports/clock.port.js';
import { PRISMA } from '../../database.module.js';
import { uuidSchema } from '../../identity/http/schemas.js';
import { AuditReadService } from '../application/audit-read.service.js';
import { SupplierCatalogService } from '../application/supplier-catalog.service.js';
import {
  auditQuerySchema,
  catalogQuerySchema,
  type AuditQueryInput,
  type CatalogQueryInput,
} from './schemas.js';
import {
  CurrentSupplierMembership,
  SupplierAccess,
} from './supplier-access.guard.js';
import type { SupplierMembershipContext } from './supplier-request.js';

/**
 * Read-only dashboards of a supplier (HU-053, HU-055, HU-059). Every route is
 * scoped by the authorized membership: the supplier id of the URL is checked
 * by the guard (404 for outsiders) and the queries filter by it.
 */
@ApiTags('suppliers')
@Controller('suppliers/:supplierId')
export class SupplierDashboardController {
  constructor(
    @Inject(SupplierCatalogService)
    private readonly catalog: SupplierCatalogService,
    @Inject(AuditReadService) private readonly audit: AuditReadService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  /** The supplier's publications of every source, 50 per page (HU-053). */
  @Get('catalog')
  @SupplierAccess({ permission: 'catalog.view' })
  async publications(
    @CurrentSupplierMembership() membership: SupplierMembershipContext,
    @Query({ schema: catalogQuerySchema }) query: CatalogQueryInput,
  ) {
    return this.catalog.list(membership.supplierId, {
      page: query.page,
      ...(query.state ? { state: query.state } : {}),
      ...(query.sourceId ? { sourceId: query.sourceId } : {}),
      ...(query.q ? { q: query.q } : {}),
    });
  }

  /** Errors of the last finished sync of one source (HU-053). */
  @Get('sources/:sourceId/sync-errors')
  @SupplierAccess({ permission: 'catalog.view' })
  async syncErrors(
    @CurrentSupplierMembership() membership: SupplierMembershipContext,
    @Param('sourceId', { schema: uuidSchema }) sourceId: string,
  ) {
    return this.catalog.syncErrors(membership.supplierId, sourceId);
  }

  /** Weekly appearances of the last 12 closed weeks, aggregated (HU-055). */
  @Get('analytics')
  @SupplierAccess({ permission: 'analytics.view' })
  async analytics(
    @CurrentSupplierMembership() membership: SupplierMembershipContext,
  ) {
    return readSupplierAnalytics(
      this.prisma,
      membership.supplierId,
      this.clock.now(),
    );
  }

  /** The OWNER's audit of members, roles, integrations and subscription. */
  @Get('audit')
  @SupplierAccess({ permission: 'audit.view' })
  async auditLog(
    @CurrentSupplierMembership() membership: SupplierMembershipContext,
    @Query({ schema: auditQuerySchema }) query: AuditQueryInput,
  ) {
    return this.audit.supplier(membership.supplierId, query);
  }
}

/** The PLATFORM_ADMIN's audit: platform and supplier events only (HU-059). */
@ApiTags('platform')
@Controller('platform/audit')
@RequirePlatformRole('PLATFORM_ADMIN')
export class PlatformAuditController {
  constructor(
    @Inject(AuditReadService) private readonly audit: AuditReadService,
  ) {}

  @Get()
  async events(@Query({ schema: auditQuerySchema }) query: AuditQueryInput) {
    return this.audit.platform(query);
  }
}
