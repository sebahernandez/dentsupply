import { Logger } from '@nestjs/common';
import { betterAuth } from 'better-auth';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { genericOAuth } from 'better-auth/plugins/generic-oauth';
import { decodeJwt } from 'jose';
import type { PrismaClient } from '@dentsupply/db';
import { sha256Hex } from '../hash.js';
import type { AuditPort } from '../../application/ports/audit.port.js';
import type { IdentityNotifier } from '../../application/identity-notifier.js';
import type { IdentityConfig } from '../../identity.config.js';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
} from '../../domain/password-policy.js';
import {
  PASSWORD_RESET_TTL_SECONDS,
  SESSION_ABSOLUTE_MAX_MS,
  SESSION_IDLE_EXPIRY_SECONDS,
  SESSION_REFRESH_AGE_SECONDS,
} from '../../domain/session-policy.js';

/** Better Auth only serves OAuth over HTTP; everything else is a Nest route. */
export const AUTH_BASE_PATH = '/auth/oauth';
export const GOOGLE_PROVIDER_ID = 'google';

export interface AuthDeps {
  config: IdentityConfig;
  prisma: PrismaClient;
  notifier: IdentityNotifier;
  audit: AuditPort;
}

/** HTTP routes of the Better Auth handler that remain reachable. */
const EXPOSED_ROUTES: ReadonlyArray<{ methods: string[]; test: RegExp }> = [
  { methods: ['POST'], test: /^\/sign-in\/social$/ },
  { methods: ['GET', 'POST'], test: /^\/callback\/google$/ },
];

const logger = new Logger('BetterAuth');

/**
 * Google is used for authentication only: no provider token is ever kept
 * (least privilege, nothing to leak). Applied to every account write.
 */
const STRIPPED_PROVIDER_TOKENS = {
  accessToken: null,
  refreshToken: null,
  idToken: null,
  accessTokenExpiresAt: null,
  refreshTokenExpiresAt: null,
};

export function createAuth(deps: AuthDeps) {
  const { config, prisma, notifier, audit } = deps;
  // Request contexts in which a brand-new user was created (Google sign-up),
  // to tell a sign-up apart from an explicit account link in audit events.
  const signUpContexts = new WeakSet<object>();

  const googlePlugin = config.google
    ? genericOAuth({
        config: [
          {
            providerId: GOOGLE_PROVIDER_ID,
            discoveryUrl: config.google.discoveryUrl,
            clientId: config.google.clientId,
            clientSecret: config.google.clientSecret,
            scopes: ['openid', 'email', 'profile'],
            pkce: true,
            // The provider is skipped (so sign-in is unavailable) unless the
            // discovery document yields an issuer and JWKS: the id_token is
            // then always verified (signature, issuer, audience, expiry, nonce).
            requireIdTokenVerification: true,
            // The id_token is already verified by the plugin when this runs.
            getUserInfo: async (tokens) => {
              if (!tokens.idToken) return null;
              const claims = decodeJwt(tokens.idToken);
              if (
                typeof claims.sub !== 'string' ||
                typeof claims.email !== 'string'
              ) {
                return null;
              }
              if (claims.email_verified !== true) {
                // Never create an account for an unverified Google email.
                await audit.record({
                  action: 'auth.google.rejected',
                  result: 'rejected',
                  metadata: {
                    reason: 'email_not_verified',
                    emailHash: sha256Hex(claims.email.trim().toLowerCase()),
                  },
                });
                return null;
              }
              return {
                id: claims.sub,
                sub: claims.sub,
                email: claims.email,
                emailVerified: true,
                name:
                  typeof claims.name === 'string' && claims.name.trim()
                    ? claims.name
                    : claims.email,
                image:
                  typeof claims.picture === 'string'
                    ? claims.picture
                    : undefined,
              };
            },
          },
        ],
      })
    : undefined;

  const surfacePlugin = {
    id: 'dentsupply-surface',
    onRequest: async (request: Request) => {
      const path = new URL(request.url).pathname;
      const relative = path.startsWith(AUTH_BASE_PATH)
        ? path.slice(AUTH_BASE_PATH.length)
        : path;
      const allowed = EXPOSED_ROUTES.some(
        (route) =>
          route.methods.includes(request.method) && route.test.test(relative),
      );
      if (!allowed) {
        return { response: new Response('Not Found', { status: 404 }) };
      }
      return undefined;
    },
    onResponse: async (response: Response) => {
      // OIDC callback rejections redirect to the error URL with ?error=code.
      const location = response.headers.get('location');
      if (response.status === 302 && location) {
        const error = safeSearchParam(location, 'error');
        if (error) {
          // Only the error code is recorded: never tokens, state or codes.
          await audit.record({
            action: 'auth.google.callback',
            result: error === 'access_denied' ? 'cancelled' : 'rejected',
            metadata: { error: error.slice(0, 64) },
          });
          logger.warn(`oauth callback rejected: ${error.slice(0, 64)}`);
        }
      }
      return undefined;
    },
  };

  return betterAuth({
    appName: 'DentSupply',
    baseURL: config.authUrl,
    basePath: AUTH_BASE_PATH,
    secret: config.authSecret,
    trustedOrigins: [config.webOrigin],
    telemetry: { enabled: false },
    // Rate limiting is an open decision (docs/DECISIONS.md): do not add it yet.
    rateLimit: { enabled: false },
    database: prismaAdapter(prisma, {
      provider: 'postgresql',
      transaction: true,
    }),
    logger: {
      level: 'warn',
      log: (level, message) => {
        // Only the message: arguments may carry provider payloads.
        if (level === 'error') logger.error(message);
        else if (level === 'warn') logger.warn(message);
      },
    },
    onAPIError: {
      errorURL: new URL('/auth/error', config.webOrigin).toString(),
    },
    user: {
      additionalFields: {
        // Null until the profile is complete (Google sign-ups).
        accountType: { type: 'string', required: false, input: true },
        specialty: { type: 'string', required: false, input: true },
      },
    },
    session: {
      expiresIn: SESSION_IDLE_EXPIRY_SECONDS,
      updateAge: SESSION_REFRESH_AGE_SECONDS,
      // Database sessions only: revocation must be immediate.
      cookieCache: { enabled: false },
      additionalFields: {
        authMethod: {
          type: 'string',
          required: false,
          input: false,
          defaultValue: 'password',
        },
      },
    },
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      autoSignIn: false,
      minPasswordLength: PASSWORD_MIN_LENGTH,
      maxPasswordLength: PASSWORD_MAX_LENGTH,
      resetPasswordTokenExpiresIn: PASSWORD_RESET_TTL_SECONDS,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, token }) => {
        const hasPassword = await prisma.account.findFirst({
          where: { userId: user.id, providerId: 'credential' },
          select: { id: true },
        });
        if (hasPassword) await notifier.sendPasswordReset(user, token);
        else await notifier.sendCreatePassword(user, token);
      },
      onPasswordReset: async ({ user }) => {
        await audit.record({
          actorUserId: user.id,
          action: 'auth.password_reset.complete',
          result: 'success',
          targetType: 'user',
          targetId: user.id,
        });
        await notifier.sendPasswordChanged(user);
      },
      onExistingUserSignUp: async ({ user }) => {
        await audit.record({
          action: 'auth.register',
          result: 'duplicate_ignored',
          metadata: { emailHash: sha256Hex(user.email) },
        });
      },
    },
    // Email verification links are issued by the API (single-use, hashed
    // storage), so Better Auth's stateless-JWT verification is not configured.
    emailVerification: {},
    verification: {
      // Password-reset tokens are stored hashed, never in plaintext.
      storeIdentifier: 'hashed',
    },
    account: {
      encryptOAuthTokens: true,
      accountLinking: {
        enabled: true,
        // A Google identity is NEVER linked implicitly, whatever the email.
        // Linking happens only through an explicit link from an active session.
        disableImplicitLinking: true,
        allowDifferentEmails: false,
      },
    },
    advanced: {
      cookiePrefix: 'dentsupply',
      useSecureCookies: config.secureCookies,
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: 'lax',
        secure: config.secureCookies,
      },
      database: { generateId: 'uuid' },
    },
    databaseHooks: {
      user: {
        create: {
          after: async (user, ctx) => {
            if (!ctx?.path?.startsWith('/callback/')) return;
            signUpContexts.add(ctx);
            await audit.record({
              actorUserId: user.id,
              action: 'auth.register.google',
              result: 'success',
              targetType: 'user',
              targetId: user.id,
            });
          },
        },
      },
      session: {
        create: {
          before: async (_session, ctx) => ({
            data: {
              authMethod: ctx?.path?.startsWith('/callback/')
                ? 'google'
                : 'password',
            },
          }),
        },
        update: {
          // HU-009 absolute lifetime: a refresh never pushes the expiry past
          // 30 days after the session was created.
          before: async (data, ctx) => {
            const createdAt = ctx?.context.session?.session.createdAt;
            if (!createdAt || !data.expiresAt) return;
            const cap = new Date(createdAt).getTime() + SESSION_ABSOLUTE_MAX_MS;
            if (new Date(data.expiresAt as Date).getTime() > cap) {
              return { data: { expiresAt: new Date(cap) } };
            }
            return;
          },
        },
      },
      account: {
        create: {
          before: async () => ({ data: STRIPPED_PROVIDER_TOKENS }),
          after: async (account, ctx) => {
            if (account.providerId !== GOOGLE_PROVIDER_ID || !ctx) return;
            if (signUpContexts.has(ctx)) return;
            await audit.record({
              actorUserId: account.userId,
              action: 'identity.google.link',
              result: 'success',
              targetType: 'account',
              targetId: account.id,
            });
          },
        },
        update: {
          before: async () => ({ data: STRIPPED_PROVIDER_TOKENS }),
        },
      },
    },
    plugins: [...(googlePlugin ? [googlePlugin] : []), surfacePlugin],
  });
}

export type IdentityAuth = ReturnType<typeof createAuth>;

function safeSearchParam(location: string, name: string): string | null {
  try {
    return new URL(location, 'http://placeholder.invalid').searchParams.get(
      name,
    );
  } catch {
    return null;
  }
}
