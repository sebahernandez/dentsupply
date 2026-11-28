import { Module } from '@nestjs/common';
import { APP_GUARD, APP_PIPE } from '@nestjs/core';
import { StandardSchemaValidationPipe } from '@nestjs/common';
import { AuthModule } from '@thallesp/nestjs-better-auth';
import { PRISMA } from '../database.module.js';
import type { PrismaClient } from '@dentsupply/db';
import { CredentialsService } from './application/credentials.service.js';
import { IdentityNotifier } from './application/identity-notifier.js';
import { AUDIT, type AuditPort } from './application/ports/audit.port.js';
import { ProfileService } from './application/profile.service.js';
import { RegistrationService } from './application/registration.service.js';
import { SessionsService } from './application/sessions.service.js';
import { AuthController } from './http/auth.controller.js';
import { IdentityGuard } from './http/identity.guard.js';
import { ProfileController } from './http/profile.controller.js';
import { SessionsController } from './http/sessions.controller.js';
import { validationException } from './http/validation.js';
import { createAuth } from './infrastructure/auth/create-auth.js';
import { IDENTITY_CONFIG, type IdentityConfig } from './identity.config.js';
import { IdentityCoreModule } from './identity-core.module.js';

@Module({
  imports: [
    IdentityCoreModule,
    // Better Auth authenticates (sessions, passwords, Google OIDC) and only
    // its OAuth routes are reachable over HTTP; the global guard below
    // replaces the library's AuthGuard to add Origin, absolute-lifetime and
    // profile-completion checks.
    AuthModule.forRootAsync({
      isGlobal: true,
      disableGlobalAuthGuard: true,
      imports: [IdentityCoreModule],
      inject: [IDENTITY_CONFIG, PRISMA, IdentityNotifier, AUDIT],
      useFactory: (
        config: IdentityConfig,
        prisma: PrismaClient,
        notifier: IdentityNotifier,
        audit: AuditPort,
      ) => ({
        auth: createAuth({ config, prisma, notifier, audit }),
        // Webhook signatures are computed over the exact bytes received: keep
        // them on `req.rawBody` (HU-031).
        // The staff's URL list of a public source (HU-033) can reach 5,000
        // URLs, about 400 KB: more than the 100 KB default, less than 1 MB.
        bodyParser: { rawBody: true, json: { limit: '1mb' } },
      }),
    }),
  ],
  controllers: [AuthController, ProfileController, SessionsController],
  providers: [
    RegistrationService,
    CredentialsService,
    ProfileService,
    SessionsService,
    { provide: APP_GUARD, useClass: IdentityGuard },
    {
      provide: APP_PIPE,
      useValue: new StandardSchemaValidationPipe({
        exceptionFactory: validationException,
      }),
    },
  ],
})
export class IdentityModule {}
