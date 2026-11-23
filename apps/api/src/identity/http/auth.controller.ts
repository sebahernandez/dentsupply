import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { AllowAnonymous } from '@thallesp/nestjs-better-auth';
import type { Request, Response } from 'express';
import { CredentialsService } from '../application/credentials.service.js';
import {
  REGISTRATION_MESSAGE,
  RegistrationService,
} from '../application/registration.service.js';
import { IDENTITY_CONFIG, type IdentityConfig } from '../identity.config.js';
import { AllowIncompleteProfile } from './identity-context.js';
import {
  emailOnlySchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  tokenBodySchema,
  type RegisterInput,
} from './schemas.js';

const RECOVERY_MESSAGE = 'Si existe una cuenta, recibirás un correo';

function forwardCookies(response: Response, cookies: string[]): void {
  for (const cookie of cookies) response.append('Set-Cookie', cookie);
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(RegistrationService)
    private readonly registration: RegistrationService,
    @Inject(CredentialsService)
    private readonly credentials: CredentialsService,
    @Inject(IDENTITY_CONFIG) private readonly config: IdentityConfig,
  ) {}

  /** Which optional sign-in methods are configured (the UI hides the rest). */
  @Get('providers')
  @AllowAnonymous()
  providers() {
    return { google: this.config.google !== undefined };
  }

  /** HU-007. Identical response whatever happens to the email. */
  @Post('register')
  @AllowAnonymous()
  @HttpCode(HttpStatus.ACCEPTED)
  async register(@Body({ schema: registerSchema }) body: RegisterInput) {
    await this.registration.register(body);
    return { message: REGISTRATION_MESSAGE };
  }

  @Post('verify-email')
  @AllowAnonymous()
  @HttpCode(HttpStatus.OK)
  async verifyEmail(
    @Body({ schema: tokenBodySchema }) body: { token: string },
  ) {
    await this.registration.verifyEmail(body.token);
    return { status: 'verified' };
  }

  @Post('resend-verification')
  @AllowAnonymous()
  @HttpCode(HttpStatus.ACCEPTED)
  async resendVerification(
    @Body({ schema: emailOnlySchema }) body: { email: string },
  ) {
    await this.registration.resendVerification(body.email);
    return { message: REGISTRATION_MESSAGE };
  }

  @Post('login')
  @AllowAnonymous()
  @HttpCode(HttpStatus.OK)
  async login(
    @Body({ schema: loginSchema }) body: { email: string; password: string },
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const result = await this.credentials.login(
      body.email,
      body.password,
      request.headers,
    );
    forwardCookies(response, result.cookies);
    return { user: result.profile };
  }

  @Post('logout')
  @AllowIncompleteProfile()
  @HttpCode(HttpStatus.OK)
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    forwardCookies(response, await this.credentials.logout(request.headers));
    return { status: 'signed_out' };
  }

  /** HU-010. Same response for known, unknown and Google-only emails. */
  @Post('forgot-password')
  @AllowAnonymous()
  @HttpCode(HttpStatus.ACCEPTED)
  async forgotPassword(
    @Body({ schema: emailOnlySchema }) body: { email: string },
  ) {
    await this.credentials.requestPasswordReset(body.email);
    return { message: RECOVERY_MESSAGE };
  }

  @Post('reset-password')
  @AllowAnonymous()
  @HttpCode(HttpStatus.OK)
  async resetPassword(
    @Body({ schema: resetPasswordSchema })
    body: {
      token: string;
      newPassword: string;
    },
  ) {
    await this.credentials.resetPassword(body.token, body.newPassword);
    return { status: 'password_updated' };
  }
}
