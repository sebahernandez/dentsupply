import { Module } from '@nestjs/common';
import type { PrismaClient } from '@dentsupply/db';
import {
  ManualSyncService,
  PlatformRoles,
  PrismaAuditLog,
  PrismaCatalogStore,
  SourceRegistryService,
  StaffNotificationService,
  SyncRequestOutbox,
} from '@dentsupply/catalog';
import {
  buildBotUserAgent,
  createEgressClient,
  type EgressClient,
} from '@dentsupply/egress';
import {
  ShopifyCredentialService,
  ShopifyInstallService,
  ShopifyWebhookService,
  WooCommerceCredentialService,
  WooCommerceInstallService,
} from '@dentsupply/integrations';
import { PlatformRoleGuard } from '../catalog-review/platform-role.guard.js';
import { CLOCK, type Clock } from '../clinics/application/ports/clock.port.js';
import { PRISMA } from '../database.module.js';
import {
  MAILER,
  type MailerPort,
} from '../identity/application/ports/mailer.port.js';
import {
  IDENTITY_CONFIG,
  type IdentityConfig,
} from '../identity/identity.config.js';
import { IdentityCoreModule } from '../identity/identity-core.module.js';
import { SupplierAccessService } from '../suppliers/application/supplier-access.service.js';
import { can } from '../suppliers/domain/supplier-policy.js';
import { SuppliersModule } from '../suppliers/suppliers.module.js';
import { ShopifyIntegrationService } from './application/shopify-integration.service.js';
import { SupplierIntegrationsService } from './application/supplier-integrations.service.js';
import { WooCommerceIntegrationService } from './application/woocommerce-integration.service.js';
import { SupplierIntegrationsController } from './http/supplier-integrations.controller.js';
import {
  PlatformShopifyAppController,
  ShopifyCallbackController,
  ShopifyWebhookController,
  SupplierShopifyController,
} from './http/shopify.controller.js';
import {
  SupplierWooCommerceController,
  WooCommerceCallbackController,
} from './http/woocommerce.controller.js';
import {
  INTEGRATIONS_CONFIG,
  SHOPIFY_EGRESS,
  loadIntegrationsConfig,
  type IntegrationsConfig,
} from './integrations.config.js';

/**
 * Private integrations (HU-031, HU-032): the Shopify OAuth connection of a
 * supplier's store, its webhooks and the staff registration of the supplier's
 * custom app, and the WooCommerce authorization with read-only keys. Every outbound call goes through the SSRF-safe egress client; tests
 * replace SHOPIFY_EGRESS with one pointed at a local mock.
 */
@Module({
  imports: [IdentityCoreModule, SuppliersModule],
  controllers: [
    SupplierIntegrationsController,
    SupplierShopifyController,
    ShopifyCallbackController,
    ShopifyWebhookController,
    PlatformShopifyAppController,
    SupplierWooCommerceController,
    WooCommerceCallbackController,
  ],
  providers: [
    {
      provide: INTEGRATIONS_CONFIG,
      inject: [IDENTITY_CONFIG],
      useFactory: (identity: IdentityConfig) =>
        loadIntegrationsConfig(process.env, identity),
    },
    {
      provide: SHOPIFY_EGRESS,
      inject: [IDENTITY_CONFIG],
      useFactory: (identity: IdentityConfig): EgressClient =>
        createEgressClient({
          userAgent: buildBotUserAgent(identity.webOrigin),
        }),
    },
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
      provide: ShopifyCredentialService,
      inject: [
        PRISMA,
        PrismaCatalogStore,
        INTEGRATIONS_CONFIG,
        SHOPIFY_EGRESS,
        CLOCK,
      ],
      useFactory: (
        prisma: PrismaClient,
        store: PrismaCatalogStore,
        config: IntegrationsConfig,
        egress: EgressClient,
        clock: Clock,
      ) =>
        new ShopifyCredentialService({
          prisma,
          store,
          cipher: config.cipher,
          egress,
          now: () => clock.now(),
        }),
    },
    {
      provide: ShopifyInstallService,
      inject: [
        PRISMA,
        PrismaCatalogStore,
        ShopifyCredentialService,
        SHOPIFY_EGRESS,
        SupplierAccessService,
        INTEGRATIONS_CONFIG,
        CLOCK,
      ],
      useFactory: (
        prisma: PrismaClient,
        store: PrismaCatalogStore,
        credentials: ShopifyCredentialService,
        egress: EgressClient,
        access: SupplierAccessService,
        config: IntegrationsConfig,
        clock: Clock,
      ) =>
        new ShopifyInstallService({
          prisma,
          store,
          credentials,
          egress,
          reconciliation: new SyncRequestOutbox(prisma),
          // Checked again at the callback: roles and the subscription may
          // have changed since the flow started.
          authorize: async (supplierId, userId) => {
            const membership = await access.findMembership(supplierId, userId);
            if (!membership || !can(membership.role, 'integrations.connect')) {
              return false;
            }
            return (await access.subscription(supplierId)).state === 'ACTIVE';
          },
          apiPublicUrl: config.apiPublicUrl,
          now: () => clock.now(),
        }),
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
    {
      provide: ShopifyWebhookService,
      inject: [
        PRISMA,
        PrismaCatalogStore,
        ShopifyCredentialService,
        SourceRegistryService,
        MAILER,
        CLOCK,
      ],
      useFactory: (
        prisma: PrismaClient,
        store: PrismaCatalogStore,
        credentials: ShopifyCredentialService,
        registry: SourceRegistryService,
        mailer: MailerPort,
        clock: Clock,
      ) => {
        const audit = new PrismaAuditLog(prisma);
        return new ShopifyWebhookService({
          prisma,
          credentials,
          registry,
          notifier: new StaffNotificationService({
            prisma,
            store,
            mailer,
            audit,
            clock,
          }),
          audit,
          now: () => clock.now(),
        });
      },
    },
    {
      provide: WooCommerceCredentialService,
      inject: [PRISMA, INTEGRATIONS_CONFIG],
      useFactory: (prisma: PrismaClient, config: IntegrationsConfig) =>
        new WooCommerceCredentialService({ prisma, cipher: config.cipher }),
    },
    {
      provide: WooCommerceInstallService,
      inject: [
        PRISMA,
        PrismaCatalogStore,
        WooCommerceCredentialService,
        SHOPIFY_EGRESS,
        SupplierAccessService,
        INTEGRATIONS_CONFIG,
        CLOCK,
      ],
      useFactory: (
        prisma: PrismaClient,
        store: PrismaCatalogStore,
        credentials: WooCommerceCredentialService,
        egress: EgressClient,
        access: SupplierAccessService,
        config: IntegrationsConfig,
        clock: Clock,
      ) =>
        new WooCommerceInstallService({
          prisma,
          store,
          credentials,
          egress,
          reconciliation: new SyncRequestOutbox(prisma),
          // Checked again at the callback: roles and the subscription may
          // have changed since the flow started.
          authorize: async (supplierId, userId) => {
            const membership = await access.findMembership(supplierId, userId);
            if (!membership || !can(membership.role, 'integrations.connect')) {
              return false;
            }
            return (await access.subscription(supplierId)).state === 'ACTIVE';
          },
          apiPublicUrl: config.apiPublicUrl,
          now: () => clock.now(),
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
    ShopifyIntegrationService,
    WooCommerceIntegrationService,
    SupplierIntegrationsService,
  ],
})
export class IntegrationsModule {}
