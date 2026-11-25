import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AllowAnonymous } from '@thallesp/nestjs-better-auth';
import type { Request, Response } from 'express';
import { ShopifyWebhookService } from '@dentsupply/integrations';
import { RequirePlatformRole } from '../../catalog-review/platform-role.guard.js';
import {
  CurrentIdentity,
  type AuthenticatedIdentity,
} from '../../identity/http/identity-context.js';
import { uuidSchema } from '../../identity/http/schemas.js';
import {
  CurrentSupplierMembership,
  SupplierAccess,
} from '../../suppliers/http/supplier-access.guard.js';
import type { SupplierMembershipContext } from '../../suppliers/http/supplier-request.js';
import { ShopifyIntegrationService } from '../application/shopify-integration.service.js';
import {
  INTEGRATIONS_CONFIG,
  type IntegrationsConfig,
} from '../integrations.config.js';
import {
  connectShopifySchema,
  shopifyAppSchema,
  type ConnectShopifyBody,
  type ShopifyAppBody,
} from './schemas.js';

/** Starts the OAuth of the supplier's Shopify store (HU-031, HU-041). */
@ApiTags('suppliers')
@Controller('suppliers/:supplierId/integrations/shopify')
export class SupplierShopifyController {
  constructor(
    @Inject(ShopifyIntegrationService)
    private readonly shopify: ShopifyIntegrationService,
  ) {}

  /**
   * OWNER or MANAGER of an approved supplier with a subscription in force
   * (the guard checks the role and the subscription on every request).
   */
  @Post('connect')
  @SupplierAccess({ permission: 'integrations.connect' })
  @HttpCode(HttpStatus.OK)
  async connect(
    @CurrentSupplierMembership() membership: SupplierMembershipContext,
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body({ schema: connectShopifySchema }) body: ConnectShopifyBody,
  ) {
    return this.shopify.connect({
      supplierId: membership.supplierId,
      userId: membership.userId,
      sessionId: identity.session.id,
      shop: body.shop,
    });
  }
}

/**
 * Where Shopify sends the merchant back. It needs the session that started
 * the flow: the `state` is bound to its user and session, so the callback of
 * someone else's link (or one opened without signing in) stores nothing.
 */
@ApiTags('integrations')
@Controller('integrations/shopify')
export class ShopifyCallbackController {
  constructor(
    @Inject(ShopifyIntegrationService)
    private readonly shopify: ShopifyIntegrationService,
    @Inject(INTEGRATIONS_CONFIG) private readonly config: IntegrationsConfig,
  ) {}

  @Get('callback')
  async callback(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ): Promise<void> {
    const landing = await this.shopify.callback({
      query,
      userId: identity.user.id,
      sessionId: identity.session.id,
    });
    const target = new URL('/proveedor/integraciones', this.config.webOrigin);
    target.searchParams.set(
      'shopify',
      landing.connected ? 'connected' : 'error',
    );
    if (!landing.connected) target.searchParams.set('code', landing.code);
    response.redirect(HttpStatus.FOUND, target.toString());
  }
}

/**
 * Public by necessity: Shopify calls it without a session. Nothing is
 * processed unless the HMAC of the raw body verifies with the client secret
 * of the supplier that owns the shop; otherwise 401.
 */
@ApiTags('integrations')
@Controller('webhooks')
export class ShopifyWebhookController {
  constructor(
    @Inject(ShopifyWebhookService)
    private readonly webhooks: ShopifyWebhookService,
  ) {}

  @Post('shopify')
  @AllowAnonymous()
  @HttpCode(HttpStatus.OK)
  async receive(@Req() request: Request & { rawBody?: Buffer }) {
    const result = await this.webhooks.handle({
      rawBody: request.rawBody,
      headers: request.headers,
    });
    if (result.status === 401) throw new UnauthorizedException();
    return { received: true };
  }
}

/** Staff registers the custom Shopify app of a supplier (pilot distribution). */
@ApiTags('platform')
@Controller('platform/suppliers/:supplierId/shopify-app')
@RequirePlatformRole('PLATFORM_ADMIN')
export class PlatformShopifyAppController {
  constructor(
    @Inject(ShopifyIntegrationService)
    private readonly shopify: ShopifyIntegrationService,
  ) {}

  @Get()
  async status(
    @Param('supplierId', { schema: uuidSchema }) supplierId: string,
  ) {
    return this.shopify.appStatus(supplierId);
  }

  /** Stores the client id and the (encrypted) client secret of the app. */
  @Put()
  async save(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('supplierId', { schema: uuidSchema }) supplierId: string,
    @Body({ schema: shopifyAppSchema }) body: ShopifyAppBody,
  ) {
    return this.shopify.saveApp(identity.user.id, supplierId, body);
  }
}
