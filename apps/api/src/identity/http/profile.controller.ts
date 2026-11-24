import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  NotFoundException,
  Param,
  Post,
  Put,
  Req,
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AllowAnonymous } from '@thallesp/nestjs-better-auth';
import type { Request, Response } from 'express';
import { ProfileService } from '../application/profile.service.js';
import { REGISTRATION_MESSAGE } from '../application/registration.service.js';
import {
  SPECIALTY_KEYS,
  SPECIALTY_LABELS,
  type Specialty,
} from '../domain/specialty.js';
import type { AccountType } from '@dentsupply/db';
import { IDENTITY_CONFIG, type IdentityConfig } from '../identity.config.js';
import {
  AllowIncompleteProfile,
  CurrentIdentity,
  type AuthenticatedIdentity,
} from './identity-context.js';
import {
  emailChangeSchema,
  tokenBodySchema,
  updateProfileSchema,
  uuidSchema,
} from './schemas.js';

@ApiTags('profile')
@Controller()
export class ProfileController {
  constructor(
    @Inject(ProfileService) private readonly profile: ProfileService,
    @Inject(IDENTITY_CONFIG) private readonly config: IdentityConfig,
  ) {}

  /** Stable catalog: keys are codes, labels are the display values. */
  @Get('specialties')
  @AllowAnonymous()
  specialties() {
    return {
      specialties: SPECIALTY_KEYS.map((key) => ({
        key,
        label: SPECIALTY_LABELS[key],
      })),
    };
  }

  @Get('me')
  @AllowIncompleteProfile()
  async me(@CurrentIdentity() identity: AuthenticatedIdentity) {
    return { user: await this.profile.getProfile(identity.user.id) };
  }

  @Get('users/:userId/profile')
  @AllowIncompleteProfile()
  async getProfile(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('userId', { schema: uuidSchema }) userId: string,
  ) {
    this.assertOwn(identity, userId);
    return { user: await this.profile.getProfile(userId) };
  }

  @Put('users/:userId/profile')
  @AllowIncompleteProfile()
  async updateProfile(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Param('userId', { schema: uuidSchema }) userId: string,
    @Body({ schema: updateProfileSchema })
    body: { name?: string; specialty?: Specialty; accountType?: AccountType },
  ) {
    this.assertOwn(identity, userId);
    return { user: await this.profile.updateProfile(userId, body) };
  }

  @Post('me/email-change')
  @HttpCode(HttpStatus.ACCEPTED)
  async requestEmailChange(
    @CurrentIdentity() identity: AuthenticatedIdentity,
    @Body({ schema: emailChangeSchema })
    body: { newEmail: string; currentPassword?: string },
  ) {
    await this.profile.requestEmailChange(identity, body);
    return { message: REGISTRATION_MESSAGE };
  }

  /** Public: the single-use link is the credential. */
  @Post('email-change/confirm')
  @AllowAnonymous()
  @HttpCode(HttpStatus.OK)
  async confirmEmailChange(
    @Body({ schema: tokenBodySchema }) body: { token: string },
  ) {
    await this.profile.confirmEmailChange(body.token);
    return { status: 'email_updated' };
  }

  @Post('me/password/create')
  @HttpCode(HttpStatus.ACCEPTED)
  async createPassword(@CurrentIdentity() identity: AuthenticatedIdentity) {
    await this.profile.requestCreatePassword(identity.user.id);
    return { message: REGISTRATION_MESSAGE };
  }

  /** Returns the Google authorization URL for an explicit account link. */
  @Post('me/google/link')
  @HttpCode(HttpStatus.OK)
  async linkGoogle(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const start = await this.profile.startGoogleLink(
      request.headers,
      this.config.webOrigin,
    );
    for (const cookie of start.cookies) response.append('Set-Cookie', cookie);
    return { url: start.url };
  }

  @Delete('me/google')
  @HttpCode(HttpStatus.NO_CONTENT)
  async unlinkGoogle(
    @CurrentIdentity() identity: AuthenticatedIdentity,
  ): Promise<void> {
    await this.profile.unlinkGoogle(identity.user.id);
  }

  /** Another user's profile is indistinguishable from a nonexistent one. */
  private assertOwn(identity: AuthenticatedIdentity, userId: string): void {
    if (identity.user.id !== userId) throw new NotFoundException();
  }
}
