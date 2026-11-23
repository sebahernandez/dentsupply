import { Module } from '@nestjs/common';
import { IdentityNotifier } from './application/identity-notifier.js';
import { AUDIT } from './application/ports/audit.port.js';
import { MAILER } from './application/ports/mailer.port.js';
import { PrismaAudit } from './infrastructure/audit/prisma-audit.js';
import { SmtpMailer } from './infrastructure/mail/smtp-mailer.js';
import { OneTimeTokenService } from './infrastructure/persistence/one-time-token.service.js';
import {
  IDENTITY_CONFIG,
  loadIdentityConfig,
  type IdentityConfig,
} from './identity.config.js';

/**
 * Ports, adapters and configuration shared by the Better Auth factory and the
 * identity services. Tests replace MAILER (InMemoryMailer) and IDENTITY_CONFIG.
 */
@Module({
  providers: [
    { provide: IDENTITY_CONFIG, useFactory: () => loadIdentityConfig() },
    {
      provide: MAILER,
      inject: [IDENTITY_CONFIG],
      useFactory: (config: IdentityConfig) => new SmtpMailer(config.smtp),
    },
    { provide: AUDIT, useClass: PrismaAudit },
    IdentityNotifier,
    OneTimeTokenService,
  ],
  exports: [
    IDENTITY_CONFIG,
    MAILER,
    AUDIT,
    IdentityNotifier,
    OneTimeTokenService,
  ],
})
export class IdentityCoreModule {}
