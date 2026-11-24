import {
  applyDecorators,
  type CanActivate,
  type ExecutionContext,
  HttpStatus,
  Inject,
  Injectable,
  SetMetadata,
  UseGuards,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AccountType } from '@dentsupply/db';
import { apiError } from './api-error.js';
import type { IdentityRequest } from './identity-context.js';

export const ACCOUNT_TYPE_KEY = 'REQUIRED_ACCOUNT_TYPE';

export interface AccountTypeRequirement {
  type: AccountType;
  message: string;
}

export const ACCOUNT_TYPE_NOT_ALLOWED = 'ACCOUNT_TYPE_NOT_ALLOWED';

const DEFAULT_MESSAGES: Record<AccountType, string> = {
  PROFESSIONAL:
    'Esta función es solo para cuentas de profesional. Tu cuenta es de proveedor.',
  SUPPLIER:
    'Esta función es solo para cuentas de proveedor. Tu cuenta es de profesional.',
};

/**
 * Capability gate by account type (HU-007). The type is read from the
 * database-backed session on every request, so the backend is the authority;
 * the web only hides links.
 *
 * A caller of the other type gets 403 ACCOUNT_TYPE_NOT_ALLOWED (not a 404):
 * the route exists for everybody and the answer is about the caller's own
 * account, which reveals nothing about anyone else's data. Routes scoped to a
 * tenant (`:clinicId`, `:supplierId`) keep their own 404 for outsiders.
 */
export const RequireAccountType = (type: AccountType, message?: string) =>
  applyDecorators(
    SetMetadata(ACCOUNT_TYPE_KEY, {
      type,
      message: message ?? DEFAULT_MESSAGES[type],
    } satisfies AccountTypeRequirement),
    UseGuards(AccountTypeGuard),
  );

@Injectable()
export class AccountTypeGuard implements CanActivate {
  constructor(@Inject(Reflector) private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<AccountTypeRequirement>(
      ACCOUNT_TYPE_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!required) return true;
    const identity = context
      .switchToHttp()
      .getRequest<IdentityRequest>().identity;
    if (identity?.user.accountType !== required.type) {
      throw apiError(
        HttpStatus.FORBIDDEN,
        ACCOUNT_TYPE_NOT_ALLOWED,
        required.message,
      );
    }
    return true;
  }
}
