import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import { AuthService } from '@thallesp/nestjs-better-auth';
import { fromNodeHeaders } from 'better-auth/node';
import type { IncomingHttpHeaders } from 'node:http';
import { Prisma, type PrismaClient } from '@dentsupply/db';
import { PRISMA } from '../../database.module.js';
import { sha256Hex } from '../infrastructure/hash.js';
import { authErrorCode } from '../infrastructure/auth/auth-error.js';
import {
  GOOGLE_PROVIDER_ID,
  type IdentityAuth,
} from '../infrastructure/auth/create-auth.js';
import { OneTimeTokenService } from '../infrastructure/persistence/one-time-token.service.js';
import {
  EMAIL_CHANGE_TTL_MS,
  RECENT_GOOGLE_AUTH_MS,
} from '../domain/session-policy.js';
import {
  rejectProfileUpdate,
  type ProfileUpdateRejection,
} from '../domain/account-type.js';
import type { Specialty } from '../domain/specialty.js';
import type { AccountType } from '@dentsupply/db';
import { apiError } from '../http/api-error.js';
import { validationException } from '../http/validation.js';
import type { AuthenticatedIdentity } from '../http/identity-context.js';
import { CredentialsService } from './credentials.service.js';
import { IdentityNotifier } from './identity-notifier.js';
import { AUDIT, type AuditPort } from './ports/audit.port.js';
import { toProfileDto, type ProfileDto } from './profile-dto.js';

const ACCOUNT_SELECT = {
  select: { providerId: true, password: true },
} as const;

export interface GoogleLinkStart {
  url: string;
  cookies: string[];
}

@Injectable()
export class ProfileService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(AuthService) private readonly auth: AuthService<IdentityAuth>,
    @Inject(OneTimeTokenService) private readonly tokens: OneTimeTokenService,
    @Inject(IdentityNotifier) private readonly notifier: IdentityNotifier,
    @Inject(CredentialsService)
    private readonly credentials: CredentialsService,
    @Inject(AUDIT) private readonly audit: AuditPort,
  ) {}

  async getProfile(userId: string): Promise<ProfileDto> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: { accounts: ACCOUNT_SELECT },
    });
    return toProfileDto(user);
  }

  async updateProfile(
    userId: string,
    input: { name?: string; specialty?: Specialty; accountType?: AccountType },
  ): Promise<ProfileDto> {
    const current = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { accountType: true, specialty: true },
    });
    const rejection = rejectProfileUpdate(current, input);
    if (rejection) throw this.profileRejection(rejection);

    // The type is chosen once: the conditional write loses to a concurrent
    // choice instead of overwriting it (and a trigger forbids any change).
    if (input.accountType !== undefined && current.accountType === null) {
      const claimed = await this.prisma.user.updateMany({
        where: { id: userId, accountType: null },
        data: {
          accountType: input.accountType,
          ...(input.accountType === 'PROFESSIONAL'
            ? { specialty: input.specialty }
            : {}),
          ...(input.name !== undefined ? { name: input.name } : {}),
        },
      });
      if (claimed.count !== 1) {
        const winner = await this.prisma.user.findUniqueOrThrow({
          where: { id: userId },
          select: { accountType: true, specialty: true },
        });
        const again = rejectProfileUpdate(winner, input);
        if (again) throw this.profileRejection(again);
      }
    } else {
      await this.prisma.user.update({
        where: { id: userId },
        data: {
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.specialty !== undefined
            ? { specialty: input.specialty }
            : {}),
        },
      });
    }
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: { accounts: ACCOUNT_SELECT },
    });
    await this.audit.record({
      actorUserId: userId,
      action: 'profile.update',
      result: 'success',
      targetType: 'user',
      targetId: userId,
      // Field names only, never the values.
      metadata: { fields: Object.keys(input) },
    });
    return toProfileDto(user);
  }

  private profileRejection(rejection: ProfileUpdateRejection) {
    switch (rejection.code) {
      case 'ACCOUNT_TYPE_IMMUTABLE':
        return apiError(
          HttpStatus.CONFLICT,
          'ACCOUNT_TYPE_IMMUTABLE',
          'El tipo de cuenta no se puede cambiar. Para usar el otro tipo, registra otra cuenta con otro correo.',
        );
      case 'ACCOUNT_TYPE_REQUIRED':
        return validationException([
          {
            path: [rejection.field],
            message: 'Elige primero el tipo de cuenta',
          },
        ]);
      case 'SPECIALTY_REQUIRED':
        return validationException([
          { path: [rejection.field], message: 'Este campo es obligatorio' },
        ]);
      case 'SPECIALTY_NOT_ALLOWED':
        return validationException([
          {
            path: [rejection.field],
            message: 'Las cuentas de proveedor no llevan especialidad',
          },
        ]);
    }
  }

  /**
   * Requests an email change. The identity is confirmed with the current
   * password, or (accounts without a password) with a Google sign-in made in
   * the last 5 minutes. The response never reveals whether the new email is
   * already in use.
   */
  async requestEmailChange(
    identity: AuthenticatedIdentity,
    input: { newEmail: string; currentPassword?: string },
  ): Promise<void> {
    const userId = identity.user.id;
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: { accounts: ACCOUNT_SELECT },
    });
    const { hasPassword } = toProfileDto(user);

    const confirmed = hasPassword
      ? await this.passwordMatches(userId, input.currentPassword)
      : this.hasRecentGoogleSignIn(identity);
    if (!confirmed) {
      await this.audit.record({
        actorUserId: userId,
        action: 'profile.email_change.request',
        result: 'identity_not_confirmed',
        targetType: 'user',
        targetId: userId,
        metadata: { method: hasPassword ? 'password' : 'google' },
      });
      throw apiError(
        HttpStatus.FORBIDDEN,
        'IDENTITY_CONFIRMATION_FAILED',
        hasPassword
          ? 'La contraseña actual es incorrecta.'
          : 'Vuelve a ingresar con Google (en los últimos 5 minutos) para confirmar tu identidad.',
      );
    }

    const taken =
      input.newEmail === user.email ||
      (await this.prisma.user.findUnique({
        where: { email: input.newEmail },
        select: { id: true },
      })) !== null;

    if (!taken) {
      const token = await this.tokens.issue({
        userId,
        purpose: 'EMAIL_CHANGE',
        ttlMs: EMAIL_CHANGE_TTL_MS,
        newEmail: input.newEmail,
      });
      await this.notifier.sendEmailChangeConfirmation(
        userId,
        input.newEmail,
        token,
      );
    }
    // Same side effects visible to the caller whether or not the email is free.
    await this.notifier.sendEmailChangeRequestedNotice(user, input.newEmail);
    await this.audit.record({
      actorUserId: userId,
      action: 'profile.email_change.request',
      result: taken ? 'ignored_unavailable' : 'success',
      targetType: 'user',
      targetId: userId,
      metadata: { newEmailHash: sha256Hex(input.newEmail) },
    });
  }

  /** Applies a confirmed email change (public: the link is the credential). */
  async confirmEmailChange(token: string): Promise<void> {
    let outcome: { userId: string; oldEmail: string; newEmail: string } | null;
    try {
      outcome = await this.tokens.consume(
        token,
        'EMAIL_CHANGE',
        async (tx, row) => {
          const user = await tx.user.findUnique({ where: { id: row.userId } });
          if (!user || !row.newEmail) return null;
          await tx.user.update({
            where: { id: user.id },
            data: { email: row.newEmail, emailVerified: true },
          });
          // Any other pending change request or verification link is now stale.
          await tx.oneTimeToken.deleteMany({
            where: { userId: user.id, consumedAt: null },
          });
          return {
            userId: user.id,
            oldEmail: user.email,
            newEmail: row.newEmail,
          };
        },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        // The address was taken between the request and the confirmation.
        outcome = null;
      } else {
        throw error;
      }
    }

    if (!outcome) {
      await this.audit.record({
        action: 'profile.email_change.confirm',
        result: 'invalid_link',
      });
      throw apiError(
        HttpStatus.BAD_REQUEST,
        'INVALID_LINK',
        'El enlace no es válido o venció.',
      );
    }
    await this.audit.record({
      actorUserId: outcome.userId,
      action: 'profile.email_change.confirm',
      result: 'success',
      targetType: 'user',
      targetId: outcome.userId,
    });
    await this.notifier.sendEmailChangedNotice(
      outcome.userId,
      outcome.oldEmail,
      outcome.newEmail,
    );
  }

  /** Sends the 1-hour single-use link to create a first password. */
  async requestCreatePassword(userId: string): Promise<void> {
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      include: { accounts: ACCOUNT_SELECT },
    });
    if (toProfileDto(user).hasPassword) {
      throw apiError(
        HttpStatus.CONFLICT,
        'PASSWORD_ALREADY_SET',
        'Tu cuenta ya tiene una contraseña. Usa la recuperación de contraseña para cambiarla.',
      );
    }
    await this.credentials.issuePasswordLink(user.id, user.email);
    await this.audit.record({
      actorUserId: userId,
      action: 'profile.password_create.request',
      result: 'success',
      targetType: 'user',
      targetId: userId,
    });
  }

  /** Starts the explicit Google link flow from an active session. */
  async startGoogleLink(
    headers: IncomingHttpHeaders,
    webOrigin: string,
  ): Promise<GoogleLinkStart> {
    try {
      const result = await this.auth.api.linkSocialAccount({
        headers: fromNodeHeaders(headers),
        body: {
          provider: GOOGLE_PROVIDER_ID,
          callbackURL: new URL('/profile', webOrigin).toString(),
          errorCallbackURL: new URL('/profile', webOrigin).toString(),
          disableRedirect: true,
        },
        returnHeaders: true,
      });
      const url = result.response.url;
      if (!url) throw new Error('missing authorization url');
      return { url, cookies: result.headers.getSetCookie() };
    } catch (error) {
      if (authErrorCode(error) === 'PROVIDER_NOT_FOUND') {
        throw apiError(
          HttpStatus.SERVICE_UNAVAILABLE,
          'GOOGLE_UNAVAILABLE',
          'El ingreso con Google no está disponible por ahora.',
        );
      }
      throw error;
    }
  }

  /** Unlinks Google only when another login method remains. */
  async unlinkGoogle(userId: string): Promise<void> {
    const accounts = await this.prisma.account.findMany({
      where: { userId },
      select: { id: true, providerId: true, password: true },
    });
    const google = accounts.find((a) => a.providerId === GOOGLE_PROVIDER_ID);
    if (!google) {
      throw apiError(
        HttpStatus.NOT_FOUND,
        'GOOGLE_NOT_LINKED',
        'Tu cuenta no tiene Google vinculado.',
      );
    }
    const hasPassword = accounts.some(
      (a) => a.providerId === 'credential' && !!a.password,
    );
    if (!hasPassword) {
      await this.audit.record({
        actorUserId: userId,
        action: 'identity.google.unlink',
        result: 'rejected_last_login_method',
        targetType: 'user',
        targetId: userId,
      });
      throw apiError(
        HttpStatus.CONFLICT,
        'LAST_LOGIN_METHOD',
        'Google es tu único método de acceso. Primero crea una contraseña.',
      );
    }
    await this.prisma.account.delete({ where: { id: google.id } });
    await this.audit.record({
      actorUserId: userId,
      action: 'identity.google.unlink',
      result: 'success',
      targetType: 'account',
      targetId: google.id,
    });
  }

  private async passwordMatches(
    userId: string,
    password: string | undefined,
  ): Promise<boolean> {
    if (!password) return false;
    const context = await this.auth.instance.$context;
    const credential =
      await context.internalAdapter.findCredentialAccount(userId);
    if (!credential?.password) return false;
    return context.password.verify({ hash: credential.password, password });
  }

  private hasRecentGoogleSignIn(identity: AuthenticatedIdentity): boolean {
    return (
      identity.session.authMethod === 'google' &&
      Date.now() - identity.session.createdAt.getTime() <= RECENT_GOOGLE_AUTH_MS
    );
  }
}
