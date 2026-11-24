import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  HttpStatus,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { AuthService } from '@thallesp/nestjs-better-auth';
import { fromNodeHeaders } from 'better-auth/node';
import type { Response } from 'express';
import type { AccountType, PrismaClient, Specialty } from '@dentsupply/db';
import { PRISMA } from '../../database.module.js';
import { isProfileComplete } from '../domain/account-type.js';
import { isPastAbsoluteLifetime } from '../domain/session-policy.js';
import type { IdentityAuth } from '../infrastructure/auth/create-auth.js';
import { IDENTITY_CONFIG, type IdentityConfig } from '../identity.config.js';
import { apiError } from './api-error.js';
import {
  ALLOW_INCOMPLETE_PROFILE,
  type AuthenticatedIdentity,
  type IdentityRequest,
} from './identity-context.js';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
// Same metadata keys as @AllowAnonymous() / @OptionalAuth() of
// @thallesp/nestjs-better-auth, so those decorators keep working.
const PUBLIC_KEY = 'PUBLIC';
const OPTIONAL_KEY = 'OPTIONAL';

/**
 * Global guard for every Nest route:
 *  1. Origin check for state-changing requests (CSRF, HU-009).
 *  2. Resolves the database session from the cookie. Invalid, revoked,
 *     expired, tampered or too-old sessions are all just "unauthenticated":
 *     the response never says which.
 *  3. Enforces the 30-day absolute session lifetime.
 *  4. Blocks users with an incomplete profile (HU-008: no account type yet,
 *     or a PROFESSIONAL without specialty) outside the routes
 *     marked with @AllowIncompleteProfile().
 */
@Injectable()
export class IdentityGuard implements CanActivate {
  private readonly trustedOrigins: Set<string>;

  constructor(
    @Inject(Reflector) private readonly reflector: Reflector,
    @Inject(AuthService) private readonly auth: AuthService<IdentityAuth>,
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    @Inject(IDENTITY_CONFIG) config: IdentityConfig,
  ) {
    this.trustedOrigins = new Set([config.webOrigin, config.authUrl]);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return true;
    const http = context.switchToHttp();
    const request = http.getRequest<IdentityRequest>();
    const response = http.getResponse<Response>();
    const targets = [context.getHandler(), context.getClass()];

    this.assertTrustedOrigin(request);

    const identity = await this.resolveIdentity(request, response);
    request.identity = identity;

    if (this.reflector.getAllAndOverride<boolean>(PUBLIC_KEY, targets)) {
      return true;
    }
    if (!identity) {
      if (this.reflector.getAllAndOverride<boolean>(OPTIONAL_KEY, targets)) {
        return true;
      }
      throw new UnauthorizedException();
    }
    if (
      !isProfileComplete(identity.user.accountType, identity.user.specialty) &&
      !this.reflector.getAllAndOverride<boolean>(
        ALLOW_INCOMPLETE_PROFILE,
        targets,
      )
    ) {
      throw new ForbiddenException({
        statusCode: HttpStatus.FORBIDDEN,
        code: 'PROFILE_INCOMPLETE',
        message:
          'Completa tu perfil (tipo de cuenta y, si eres profesional, tu especialidad odontológica) para usar la plataforma.',
      });
    }
    return true;
  }

  /**
   * State-changing requests must come from a trusted origin. Browsers always
   * send Origin (or at least Referer) on cross-site writes; a request that
   * carries cookies but neither header is rejected as well.
   */
  private assertTrustedOrigin(request: IdentityRequest): void {
    if (SAFE_METHODS.has(request.method)) return;
    const origin = request.headers.origin;
    if (origin !== undefined) {
      if (!this.trustedOrigins.has(origin)) throw this.untrustedOrigin();
      return;
    }
    const referer = request.headers.referer;
    if (referer) {
      let refererOrigin: string | null = null;
      try {
        refererOrigin = new URL(referer).origin;
      } catch {
        // Unparseable Referer: treated as untrusted.
      }
      if (!refererOrigin || !this.trustedOrigins.has(refererOrigin)) {
        throw this.untrustedOrigin();
      }
      return;
    }
    if (request.headers.cookie) throw this.untrustedOrigin();
  }

  private untrustedOrigin() {
    return apiError(
      HttpStatus.FORBIDDEN,
      'UNTRUSTED_ORIGIN',
      'Origen no permitido.',
    );
  }

  private async resolveIdentity(
    request: IdentityRequest,
    response: Response,
  ): Promise<AuthenticatedIdentity | null> {
    if (!request.headers.cookie) return null;
    const result = await this.auth.api.getSession({
      headers: fromNodeHeaders(request.headers),
      returnHeaders: true,
    });
    const data = result.response;
    if (!data) return null;

    if (isPastAbsoluteLifetime(data.session.createdAt)) {
      // HU-009: sessions never outlive 30 days from creation, even with
      // continuous use. Delete it so it cannot be used again.
      await this.prisma.session.deleteMany({
        where: { token: data.session.token },
      });
      return null;
    }

    // Forward cookie refreshes (a renewed session extends the cookie too).
    for (const cookie of result.headers.getSetCookie()) {
      response.append('Set-Cookie', cookie);
    }
    const user = data.user as typeof data.user & {
      accountType?: AccountType | null;
      specialty?: Specialty | null;
    };
    const session = data.session as typeof data.session & {
      authMethod?: string | null;
    };
    return {
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        emailVerified: user.emailVerified,
        accountType: user.accountType ?? null,
        specialty: user.specialty ?? null,
      },
      session: {
        id: session.id,
        token: session.token,
        createdAt: new Date(session.createdAt),
        expiresAt: new Date(session.expiresAt),
        authMethod: session.authMethod ?? 'password',
      },
    };
  }
}
