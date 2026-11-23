import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { AuthService } from '@thallesp/nestjs-better-auth';
import { fromNodeHeaders } from 'better-auth/node';
import type { IncomingHttpHeaders } from 'node:http';
import type { PrismaClient } from '@dentsupply/db';
import { PRISMA } from '../../database.module.js';
import { sha256Hex } from '../infrastructure/hash.js';
import { authErrorCode } from '../infrastructure/auth/auth-error.js';
import type { IdentityAuth } from '../infrastructure/auth/create-auth.js';
import { apiError } from '../http/api-error.js';
import { IdentityNotifier } from './identity-notifier.js';
import { AUDIT, type AuditPort } from './ports/audit.port.js';
import { toProfileDto, type ProfileDto } from './profile-dto.js';

export interface LoginResult {
  /** Set-Cookie header values to forward to the client. */
  cookies: string[];
  profile: ProfileDto;
}

/** Local credentials: login, logout and password recovery (HU-009, HU-010). */
@Injectable()
export class CredentialsService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(AuthService) private readonly auth: AuthService<IdentityAuth>,
    @Inject(IdentityNotifier) private readonly notifier: IdentityNotifier,
    @Inject(AUDIT) private readonly audit: AuditPort,
  ) {}

  async login(
    email: string,
    password: string,
    headers: IncomingHttpHeaders,
  ): Promise<LoginResult> {
    let result;
    try {
      result = await this.auth.api.signInEmail({
        body: { email, password },
        headers: fromNodeHeaders(headers),
        returnHeaders: true,
      });
    } catch (error) {
      const code = authErrorCode(error);
      if (code === 'EMAIL_NOT_VERIFIED') {
        await this.audit.record({
          action: 'auth.login',
          result: 'failure',
          metadata: {
            reason: 'email_not_verified',
            emailHash: sha256Hex(email),
          },
        });
        throw apiError(
          HttpStatus.FORBIDDEN,
          'EMAIL_NOT_VERIFIED',
          'Debes verificar tu correo antes de ingresar.',
          { canResendVerification: true },
        );
      }
      if (code === 'INVALID_EMAIL_OR_PASSWORD') {
        await this.audit.record({
          action: 'auth.login',
          result: 'failure',
          metadata: {
            reason: 'invalid_credentials',
            emailHash: sha256Hex(email),
          },
        });
        throw apiError(
          HttpStatus.UNAUTHORIZED,
          'INVALID_CREDENTIALS',
          'Email o contraseña incorrectos.',
        );
      }
      throw error;
    }

    const userId = result.response.user.id;
    await this.audit.record({
      actorUserId: userId,
      action: 'auth.login',
      result: 'success',
      targetType: 'user',
      targetId: userId,
    });
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: { accounts: { select: { providerId: true, password: true } } },
    });
    return {
      cookies: result.headers.getSetCookie(),
      profile: toProfileDto(user),
    };
  }

  /** Deletes the current session and returns the cookie-clearing headers. */
  async logout(headers: IncomingHttpHeaders): Promise<string[]> {
    const result = await this.auth.api.signOut({
      headers: fromNodeHeaders(headers),
      returnHeaders: true,
    });
    return result.headers.getSetCookie();
  }

  /**
   * Starts a password recovery. The outcome is never observable by the caller:
   * unknown emails get nothing, Google-only accounts get a reminder email,
   * and accounts with a password get a single-use link (valid 1 hour) that
   * replaces any previous one.
   */
  async requestPasswordReset(email: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { email },
      include: { accounts: { select: { providerId: true, password: true } } },
    });
    if (!user) {
      await this.audit.record({
        action: 'auth.password_reset.request',
        result: 'unknown_email',
        metadata: { emailHash: sha256Hex(email) },
      });
      return;
    }

    if (!toProfileDto(user).hasPassword) {
      await this.audit.record({
        actorUserId: user.id,
        action: 'auth.password_reset.request',
        result: 'google_only',
        targetType: 'user',
        targetId: user.id,
      });
      await this.notifier.sendGoogleSignInNotice(user);
      return;
    }

    await this.issuePasswordLink(user.id, user.email);
    await this.audit.record({
      actorUserId: user.id,
      action: 'auth.password_reset.request',
      result: 'success',
      targetType: 'user',
      targetId: user.id,
    });
  }

  /**
   * Issues a reset/create-password link through Better Auth. Better Auth does
   * NOT invalidate earlier reset tokens on its own, so they are deleted first
   * (verification values are keyed by the user id in `value`).
   */
  async issuePasswordLink(userId: string, email: string): Promise<void> {
    await this.prisma.verification.deleteMany({ where: { value: userId } });
    await this.auth.api.requestPasswordReset({ body: { email } });
  }

  /** Sets the new password with a reset token and revokes every session. */
  async resetPassword(token: string, newPassword: string): Promise<void> {
    try {
      await this.auth.api.resetPassword({ body: { token, newPassword } });
    } catch (error) {
      if (authErrorCode(error) === 'INVALID_TOKEN') {
        await this.audit.record({
          action: 'auth.password_reset.complete',
          result: 'invalid_link',
        });
        throw apiError(
          HttpStatus.BAD_REQUEST,
          'INVALID_LINK',
          'El enlace no es válido o venció. Solicita uno nuevo.',
          { canRequestNew: true },
        );
      }
      throw error;
    }
  }
}
