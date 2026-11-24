import {
  createParamDecorator,
  SetMetadata,
  type ExecutionContext,
} from '@nestjs/common';
import type { Request } from 'express';
import type { AccountType, Specialty } from '@dentsupply/db';

export interface AuthenticatedIdentity {
  user: {
    id: string;
    email: string;
    name: string;
    emailVerified: boolean;
    /** Null until the account chooses its type (Google sign-ups). */
    accountType: AccountType | null;
    /** Null while incomplete, and always null for SUPPLIER accounts. */
    specialty: Specialty | null;
  };
  session: {
    id: string;
    token: string;
    createdAt: Date;
    expiresAt: Date;
    /** How this session was created: "password" or "google". */
    authMethod: string;
  };
}

export type IdentityRequest = Request & {
  identity?: AuthenticatedIdentity | null;
};

export const ALLOW_INCOMPLETE_PROFILE = 'ALLOW_INCOMPLETE_PROFILE';

/**
 * Lets a route be used before the profile (dental specialty) is complete.
 * Every other authenticated route answers 403 PROFILE_INCOMPLETE until then.
 */
export const AllowIncompleteProfile = () =>
  SetMetadata(ALLOW_INCOMPLETE_PROFILE, true);

/** The authenticated identity resolved by the global IdentityGuard. */
export const CurrentIdentity = createParamDecorator(
  (_data: unknown, context: ExecutionContext): AuthenticatedIdentity => {
    const request = context.switchToHttp().getRequest<IdentityRequest>();
    if (!request.identity) {
      throw new Error('CurrentIdentity used on a route without authentication');
    }
    return request.identity;
  },
);
