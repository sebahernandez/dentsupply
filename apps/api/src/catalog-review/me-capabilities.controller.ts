import { Controller, Get, Inject } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { PlatformRoles } from '@dentsupply/catalog';
import {
  CurrentIdentity,
  type AuthenticatedIdentity,
} from '../identity/http/identity-context.js';

/**
 * What the signed-in user may use, so the web app can decide which navigation
 * to offer. Strictly about the caller: it never takes an id and never lists
 * roles or other users. It is a UX hint only; every staff route still checks
 * the role itself and answers 404 to everyone else.
 */
@ApiTags('catalog-review')
@Controller('me/capabilities')
export class MeCapabilitiesController {
  constructor(@Inject(PlatformRoles) private readonly roles: PlatformRoles) {}

  @Get()
  async capabilities(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return {
      catalogReview: await this.roles.has(identity.user.id, 'CATALOG_REVIEWER'),
      platformAdmin: await this.roles.has(identity.user.id, 'PLATFORM_ADMIN'),
    };
  }
}
