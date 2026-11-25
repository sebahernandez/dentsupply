import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@dentsupply/db';
import {
  ShopifyCredentialService,
  ShopifyInstallError,
  ShopifyInstallService,
  type CompleteResult,
  type ShopifyInstallFailure,
} from '@dentsupply/integrations';
import { PRISMA } from '../../database.module.js';
import {
  AUDIT,
  type AuditPort,
} from '../../identity/application/ports/audit.port.js';
import { apiError } from '../../identity/http/api-error.js';
import { notFound } from '../../suppliers/application/supplier-errors.js';

const MESSAGES: Record<
  'INVALID_SHOP' | 'APP_NOT_CONFIGURED' | 'SHOP_ALREADY_CONNECTED',
  { status: HttpStatus; message: string }
> = {
  INVALID_SHOP: {
    status: HttpStatus.BAD_REQUEST,
    message:
      'Ingresa el dominio de tu tienda con el formato mitienda.myshopify.com.',
  },
  APP_NOT_CONFIGURED: {
    status: HttpStatus.CONFLICT,
    message:
      'La aplicación de Shopify de tu empresa aún no está configurada. Escríbenos para activarla.',
  },
  SHOP_ALREADY_CONNECTED: {
    status: HttpStatus.CONFLICT,
    message: 'Esa tienda ya está conectada a otro proveedor.',
  },
};

/** Screens the browser lands on after the OAuth callback (Spanish copy lives in the web app). */
export type CallbackLanding =
  { connected: true } | { connected: false; code: ShopifyInstallFailure };

@Injectable()
export class ShopifyIntegrationService {
  constructor(
    @Inject(ShopifyInstallService)
    private readonly install: ShopifyInstallService,
    @Inject(ShopifyCredentialService)
    private readonly credentials: ShopifyCredentialService,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(AUDIT) private readonly audit: AuditPort,
  ) {}

  /** Starts the OAuth flow of the caller's supplier. */
  async connect(input: {
    supplierId: string;
    userId: string;
    sessionId: string;
    shop: string;
  }) {
    try {
      const started = await this.install.start(input);
      return {
        authorizationUrl: started.authorizationUrl,
        expiresAt: started.expiresAt.toISOString(),
      };
    } catch (error) {
      if (error instanceof ShopifyInstallError) {
        const mapped = MESSAGES[error.code as keyof typeof MESSAGES];
        if (mapped) {
          throw apiError(mapped.status, error.code, mapped.message);
        }
      }
      throw error;
    }
  }

  /** Completes the callback and audits the outcome; never leaks details. */
  async callback(input: {
    query: Record<string, unknown>;
    userId: string;
    sessionId: string;
  }): Promise<CallbackLanding> {
    const result: CompleteResult = await this.install.complete(input);
    if (result.ok) return { connected: true };
    try {
      await this.audit.record({
        actorUserId: input.userId,
        action: 'supplier.integration.connect',
        result: 'failure',
        targetType: 'integration',
        metadata: { kind: 'SHOPIFY', code: result.code },
      });
    } catch {
      // An audit failure never changes what the person sees.
    }
    return { connected: false, code: result.code };
  }

  // ---- the supplier's custom app (PLATFORM_ADMIN) ------------------------

  async saveApp(
    actorUserId: string,
    supplierId: string,
    app: { clientId: string; clientSecret: string },
  ) {
    const supplier = await this.prisma.supplier.findUnique({
      where: { id: supplierId },
      select: { id: true },
    });
    if (!supplier) throw notFound();
    const saved = await this.credentials.saveApp(
      supplierId,
      app.clientId,
      app.clientSecret,
    );
    await this.audit.record({
      actorUserId,
      action: 'platform.shopify_app.set',
      result: 'success',
      targetType: 'supplier',
      targetId: supplierId,
      // The client id is public; the secret is never recorded.
      metadata: { updated: saved.updated, clientId: app.clientId },
    });
    return this.appStatus(supplierId);
  }

  /** Whether the app is configured. The secret is never returned. */
  async appStatus(supplierId: string) {
    const row = await this.prisma.shopifyApp.findUnique({
      where: { supplierId },
      select: { clientId: true, updatedAt: true },
    });
    if (!row) {
      const supplier = await this.prisma.supplier.findUnique({
        where: { id: supplierId },
        select: { id: true },
      });
      if (!supplier) throw notFound();
    }
    return {
      app: row
        ? {
            configured: true as const,
            clientId: row.clientId,
            updatedAt: row.updatedAt.toISOString(),
          }
        : { configured: false as const },
    };
  }
}
