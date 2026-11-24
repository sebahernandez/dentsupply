import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { AuthService } from '@thallesp/nestjs-better-auth';
import type { PrismaClient } from '@dentsupply/db';
import { PRISMA } from '../../database.module.js';
import { sha256Hex } from '../infrastructure/hash.js';
import { OneTimeTokenService } from '../infrastructure/persistence/one-time-token.service.js';
import type { IdentityAuth } from '../infrastructure/auth/create-auth.js';
import { EMAIL_VERIFICATION_TTL_MS } from '../domain/session-policy.js';
import { apiError } from '../http/api-error.js';
import type { RegisterInput } from '../http/schemas.js';
import { IdentityNotifier } from './identity-notifier.js';
import { AUDIT, type AuditPort } from './ports/audit.port.js';

/** The same text for every registration outcome (no account enumeration). */
export const REGISTRATION_MESSAGE = 'Revisa tu correo para continuar';

@Injectable()
export class RegistrationService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(AuthService) private readonly auth: AuthService<IdentityAuth>,
    @Inject(OneTimeTokenService) private readonly tokens: OneTimeTokenService,
    @Inject(IdentityNotifier) private readonly notifier: IdentityNotifier,
    @Inject(AUDIT) private readonly audit: AuditPort,
  ) {}

  /**
   * Registers a PROFESSIONAL or SUPPLIER account. The caller always gets the same response,
   * whether the account was created, the email already existed, or the
   * verification email could not be delivered.
   */
  async register(input: RegisterInput): Promise<void> {
    let createdUserId: string | null = null;
    try {
      const result = await this.auth.api.signUpEmail({
        body: {
          name: input.name,
          email: input.email,
          password: input.password,
          accountType: input.accountType,
          ...(input.accountType === 'PROFESSIONAL'
            ? { specialty: input.specialty }
            : {}),
        },
      });
      // For an existing email Better Auth answers with a synthetic user that
      // was never stored; only a stored row means this call created it.
      const stored = await this.prisma.user.findUnique({
        where: { id: result.user.id },
        select: { id: true },
      });
      createdUserId = stored?.id ?? null;
    } catch (error) {
      // A concurrent registration with the same email loses on the unique
      // constraint: that is a duplicate, not a failure.
      const existing = await this.prisma.user.findUnique({
        where: { email: input.email },
        select: { id: true },
      });
      if (!existing) throw error;
    }

    if (!createdUserId) {
      await this.audit.record({
        action: 'auth.register',
        result: 'duplicate_ignored',
        metadata: { emailHash: sha256Hex(input.email) },
      });
      return;
    }

    await this.audit.record({
      actorUserId: createdUserId,
      action: 'auth.register',
      result: 'success',
      targetType: 'user',
      targetId: createdUserId,
    });
    await this.sendVerification(createdUserId, input.email);
  }

  /** Consumes a verification token; throws a generic invalid-link error. */
  async verifyEmail(token: string): Promise<void> {
    const userId = await this.tokens.consume(
      token,
      'EMAIL_VERIFICATION',
      async (tx, row) => {
        await tx.user.update({
          where: { id: row.userId },
          data: { emailVerified: true },
        });
        return row.userId;
      },
    );
    if (!userId) {
      await this.audit.record({
        action: 'auth.email_verification',
        result: 'invalid_link',
      });
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_LINK',
        'El enlace no es válido o venció. Solicita uno nuevo.',
        { canResend: true },
      );
    }
    await this.audit.record({
      actorUserId: userId,
      action: 'auth.email_verification',
      result: 'success',
      targetType: 'user',
      targetId: userId,
    });
  }

  /** Resends the verification email; silent when there is nothing to send. */
  async resendVerification(email: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, emailVerified: true },
    });
    if (!user || user.emailVerified) {
      await this.audit.record({
        action: 'auth.verification_resend',
        result: 'ignored',
        metadata: { emailHash: sha256Hex(email) },
      });
      return;
    }
    await this.audit.record({
      actorUserId: user.id,
      action: 'auth.verification_resend',
      result: 'success',
      targetType: 'user',
      targetId: user.id,
    });
    await this.sendVerification(user.id, user.email);
  }

  private async sendVerification(userId: string, email: string): Promise<void> {
    const token = await this.tokens.issue({
      userId,
      purpose: 'EMAIL_VERIFICATION',
      ttlMs: EMAIL_VERIFICATION_TTL_MS,
    });
    await this.notifier.sendVerification({ id: userId, email }, token);
  }
}
