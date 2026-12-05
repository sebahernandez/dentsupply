import {
  Module,
  RequestMethod,
  type MiddlewareConsumer,
  type NestModule,
} from '@nestjs/common';
import express from 'express';
import type { PrismaClient } from '@dentsupply/db';
import {
  ManualSyncService,
  PlatformRoles,
  PrismaCatalogStore,
  SourceRegistryService,
  SupplierNotificationService,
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
import { URL_LIST_BODY_LIMIT, URL_LIST_ROUTE } from './http/body-limits.js';
import { PlatformSourcesController } from './http/platform-sources.controller.js';

/**
 * Sources registry (HU-030): registration, permission evidence of public
 * sources, pause and resume. Staff only (PLATFORM_ADMIN). The syncs
 * themselves run in the worker, which shares SourceRegistryService.
 */
@Module({
  imports: [IdentityCoreModule],
  controllers: [PlatformSourcesController],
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
      provide: SourceRegistryService,
      inject: [PRISMA, PrismaCatalogStore, CLOCK],
      useFactory: (
        prisma: PrismaClient,
        store: PrismaCatalogStore,
        clock: Clock,
      ) =>
        new SourceRegistryService({
          prisma,
          store,
          clock,
          // Resuming a private source requests a full reconciliation.
          reconciliation: new SyncRequestOutbox(prisma),
        }),
    },
    {
      provide: ManualSyncService,
      inject: [PRISMA, PrismaCatalogStore, CLOCK],
      useFactory: (
        prisma: PrismaClient,
        store: PrismaCatalogStore,
        clock: Clock,
      ) =>
        new ManualSyncService({
          prisma,
          store,
          queue: new SyncRequestOutbox(prisma),
          clock,
        }),
    },
    {
      provide: SupplierNotificationService,
      inject: [PRISMA, MAILER],
      useFactory: (prisma: PrismaClient, mailer: MailerPort) =>
        new SupplierNotificationService({ prisma, mailer }),
    },
  ],
})
export class SourcesModule implements NestModule {
  /**
   * The only route allowed a body above the default 100 KB: the staff's URL
   * list (up to 5,000 URLs). The global parser skips it (see
   * `jsonBodyOutsideUrlList`), so no other route ever gets the larger limit.
   */
  configure(consumer: MiddlewareConsumer): void {
    consumer
      .apply(express.json({ limit: URL_LIST_BODY_LIMIT }))
      .forRoutes({ path: URL_LIST_ROUTE, method: RequestMethod.PUT });
  }
}
