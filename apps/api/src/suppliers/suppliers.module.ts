import { Module } from '@nestjs/common';
import type { PrismaClient } from '@dentsupply/db';
import {
  PlatformRoles,
  PrismaAuditLog,
  PrismaCatalogStore,
  SubscriptionLifecycleService,
  SupplierSuspensionService,
  SyncRequestOutbox,
} from '@dentsupply/catalog';
import { PlatformRoleGuard } from '../catalog-review/platform-role.guard.js';
import { CLOCK, type Clock } from '../clinics/application/ports/clock.port.js';
import { SystemClock } from '../clinics/infrastructure/system-clock.js';
import { PRISMA } from '../database.module.js';
import {
  MAILER,
  type MailerPort,
} from '../identity/application/ports/mailer.port.js';
import { IdentityCoreModule } from '../identity/identity-core.module.js';
import { AuditReadService } from './application/audit-read.service.js';
import { SupplierCatalogService } from './application/supplier-catalog.service.js';
import { SubscriptionsService } from './application/subscriptions.service.js';
import { SupplierAccessService } from './application/supplier-access.service.js';
import { SupplierApprovalService } from './application/supplier-approval.service.js';
import { SupplierInvitationsService } from './application/supplier-invitations.service.js';
import { SupplierMembersService } from './application/supplier-members.service.js';
import { SupplierPanelService } from './application/supplier-panel.service.js';
import { SupplierRequestsService } from './application/supplier-requests.service.js';
import { PlatformSuppliersController } from './http/platform-suppliers.controller.js';
import { SupplierAccessGuard } from './http/supplier-access.guard.js';
import {
  PlatformAuditController,
  SupplierDashboardController,
} from './http/supplier-dashboard.controller.js';
import { SupplierInvitationLinksController } from './http/supplier-invitation-links.controller.js';
import { SupplierPanelController } from './http/supplier-panel.controller.js';
import {
  MeSupplierController,
  SupplierRequestsController,
} from './http/supplier-requests.controller.js';

/**
 * Suppliers (HU-038..HU-041): the supplier request, its approval by the
 * platform staff, subscription periods and the roles of a supplier's members.
 * Authorization is evaluated here, per request; Better Auth only authenticates.
 * Time-driven state (expiry, reactivation, reminders) is derived from the
 * periods by SubscriptionLifecycleService, which the worker also runs.
 */
@Module({
  imports: [IdentityCoreModule],
  controllers: [
    SupplierRequestsController,
    MeSupplierController,
    PlatformSuppliersController,
    SupplierPanelController,
    SupplierInvitationLinksController,
    SupplierDashboardController,
    PlatformAuditController,
  ],
  providers: [
    { provide: CLOCK, useClass: SystemClock },
    {
      provide: PlatformRoles,
      inject: [PRISMA],
      useFactory: (prisma: PrismaClient) => new PlatformRoles(prisma),
    },
    PlatformRoleGuard,
    {
      provide: PrismaCatalogStore,
      inject: [PRISMA],
      useFactory: (prisma: PrismaClient) => new PrismaCatalogStore(prisma),
    },
    {
      provide: SupplierSuspensionService,
      inject: [PRISMA, PrismaCatalogStore],
      useFactory: (prisma: PrismaClient, store: PrismaCatalogStore) =>
        new SupplierSuspensionService({
          store,
          audit: new PrismaAuditLog(prisma),
        }),
    },
    {
      provide: SubscriptionLifecycleService,
      inject: [
        PRISMA,
        PrismaCatalogStore,
        SupplierSuspensionService,
        MAILER,
        CLOCK,
      ],
      useFactory: (
        prisma: PrismaClient,
        store: PrismaCatalogStore,
        suspension: SupplierSuspensionService,
        mailer: MailerPort,
        clock: Clock,
      ) =>
        new SubscriptionLifecycleService({
          prisma,
          store,
          suspension,
          audit: new PrismaAuditLog(prisma),
          mailer,
          reconciliation: new SyncRequestOutbox(prisma),
          clock,
        }),
    },
    SupplierAccessService,
    SupplierAccessGuard,
    SupplierRequestsService,
    SupplierApprovalService,
    SubscriptionsService,
    SupplierMembersService,
    SupplierInvitationsService,
    SupplierPanelService,
    SupplierCatalogService,
    AuditReadService,
  ],
  // The lifecycle service is exported so tests (and, later, the connectors
  // of 7c/7d) can run the same sweep the worker runs.
  exports: [
    SubscriptionLifecycleService,
    // The Shopify connect route (IntegrationsModule) is authorized the same way.
    SupplierAccessService,
    SupplierAccessGuard,
    CLOCK,
  ],
})
export class SuppliersModule {}
