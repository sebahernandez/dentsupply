import { Module } from '@nestjs/common';
import type { PrismaClient } from '@dentsupply/db';
import {
  MatchingService,
  PlatformRoles,
  PrismaAuditLog,
  ReviewService,
} from '@dentsupply/catalog';
import { PRISMA } from '../database.module.js';
import { CatalogReportsController } from './catalog-reports.controller.js';
import { CatalogReviewController } from './catalog-review.controller.js';
import { MeCapabilitiesController } from './me-capabilities.controller.js';
import { PlatformRoleGuard } from './platform-role.guard.js';

/**
 * Catalog review (HU-029): staff queue and corrections, and professional
 * reports. Domain logic lives in @dentsupply/catalog; this module is transport
 * and authorization only.
 */
@Module({
  controllers: [
    CatalogReviewController,
    CatalogReportsController,
    MeCapabilitiesController,
  ],
  providers: [
    {
      provide: PlatformRoles,
      inject: [PRISMA],
      useFactory: (prisma: PrismaClient) => new PlatformRoles(prisma),
    },
    {
      provide: MatchingService,
      inject: [PRISMA],
      useFactory: (prisma: PrismaClient) =>
        new MatchingService({ prisma, audit: new PrismaAuditLog(prisma) }),
    },
    {
      provide: ReviewService,
      inject: [PRISMA, MatchingService],
      useFactory: (prisma: PrismaClient, matching: MatchingService) =>
        new ReviewService({ prisma, matching }),
    },
    PlatformRoleGuard,
  ],
})
export class CatalogReviewModule {}
