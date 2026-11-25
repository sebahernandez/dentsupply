import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AllowAnonymous } from '@thallesp/nestjs-better-auth';
import type { Response } from 'express';
import {
  CurrentIdentity,
  type AuthenticatedIdentity,
} from '../../identity/http/identity-context.js';
import {
  CurrentSupplierMembership,
  SupplierAccess,
} from '../../suppliers/http/supplier-access.guard.js';
import type { SupplierMembershipContext } from '../../suppliers/http/supplier-request.js';
import {
  WOOCOMMERCE_FAILURE_MESSAGES,
  WooCommerceIntegrationService,
} from '../application/woocommerce-integration.service.js';
import {
  INTEGRATIONS_CONFIG,
  type IntegrationsConfig,
} from '../integrations.config.js';
import {
  connectWooCommerceSchema,
  type ConnectWooCommerceBody,
} from './schemas.js';

/** Starts the authorization of the supplier's WooCommerce store (HU-032, HU-041). */
@ApiTags('suppliers')
@Controller('suppliers/:supplierId/integrations/woocommerce')
export class SupplierWooCommerceController {
  constructor(
    @Inject(WooCommerceIntegrationService)
    private readonly woocommerce: WooCommerceIntegrationService,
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
    @Body({ schema: connectWooCommerceSchema }) body: ConnectWooCommerceBody,
  ) {
    return this.woocommerce.connect({
      supplierId: membership.supplierId,
      userId: membership.userId,
      sessionId: identity.session.id,
      storeUrl: body.storeUrl,
    });
  }
}

/**
 * Public by necessity: the merchant's WordPress posts the keys to it without
 * a session and without a signature. Nothing is stored unless the body
 * carries a live single-use token (unknown, expired and used ones are
 * discarded), read-only keys, and keys that work against the store
 * registered when the flow started. It always answers 200 quickly; the
 * merchant's browser learns the outcome through the return URL.
 */
@ApiTags('integrations')
@Controller('integrations/woocommerce')
export class WooCommerceCallbackController {
  constructor(
    @Inject(WooCommerceIntegrationService)
    private readonly woocommerce: WooCommerceIntegrationService,
    @Inject(INTEGRATIONS_CONFIG) private readonly config: IntegrationsConfig,
  ) {}

  @Post('callback')
  @AllowAnonymous()
  @HttpCode(HttpStatus.OK)
  async callback(@Body() body: unknown) {
    return this.woocommerce.callback(body);
  }

  /**
   * `return_url` of the flow: WooCommerce appends `success` and `user_id`
   * (our token). It needs the session that started the flow, so someone
   * else's link tells nothing.
   */
  @Get('return')
  async return(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ): Promise<void> {
    const landing = await this.woocommerce.returned({
      token: query.user_id,
      success: query.success === '1',
      userId: identity.user.id,
      sessionId: identity.session.id,
    });
    const target = new URL('/proveedor/integraciones', this.config.webOrigin);
    target.searchParams.set(
      'woocommerce',
      landing.connected ? 'connected' : 'error',
    );
    if (!landing.connected) {
      target.searchParams.set('code', landing.code);
      target.searchParams.set(
        'message',
        WOOCOMMERCE_FAILURE_MESSAGES[landing.code],
      );
    }
    response.redirect(HttpStatus.FOUND, target.toString());
  }
}
