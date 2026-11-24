import { Module } from '@nestjs/common';
import type { PrismaClient } from '@dentsupply/db';
import {
  PlatformRoles,
  PrismaCatalogStore,
  SourceRegistryService,
} from '@dentsupply/catalog';
import { PlatformRoleGuard } from '../catalog-review/platform-role.guard.js';
import { CLOCK, type Clock } from '../clinics/application/ports/clock.port.js';
import { SystemClock } from '../clinics/infrastructure/system-clock.js';
import { PRISMA } from '../database.module.js';
import { IdentityCoreModule } from '../identity/identity-core.module.js';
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
      ) => new SourceRegistryService({ prisma, store, clock }),
    },
  ],
})
export class SourcesModule {}
