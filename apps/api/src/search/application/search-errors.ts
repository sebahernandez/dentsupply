import { HttpException, HttpStatus } from '@nestjs/common';
import { apiError } from '../../identity/http/api-error.js';
import type { QuotaView } from './anonymous-quota.service.js';

/**
 * An unexpected failure while searching (HU-006). It carries NO details: the
 * original error can quote the query text (Prisma messages include bound
 * values), so it is dropped at the boundary. The filter turns it into a 503
 * with the request id as the reference for support.
 */
export class SearchFailedError extends Error {
  constructor() {
    super('search failed');
    this.name = 'SearchFailedError';
  }
}

export const SEARCH_FAILED_BODY = {
  code: 'SEARCH_FAILED',
  message:
    'No pudimos completar la búsqueda. Inténtalo de nuevo en un momento.',
} as const;

/** 403 QUOTA_EXHAUSTED: the search was NOT executed (HU-001). */
export class QuotaExhaustedException extends HttpException {
  constructor(quota: QuotaView, pendingSaved: boolean) {
    super(
      {
        statusCode: HttpStatus.FORBIDDEN,
        code: 'QUOTA_EXHAUSTED',
        message:
          'Usaste tus búsquedas gratuitas. Regístrate o inicia sesión para seguir buscando.',
        signup: true,
        pendingSaved,
        quota,
      },
      HttpStatus.FORBIDDEN,
    );
  }
}

export const pendingNotFound = () =>
  apiError(
    HttpStatus.NOT_FOUND,
    'PENDING_NOT_FOUND',
    'No hay una búsqueda pendiente.',
  );

export const emailNotVerified = () =>
  apiError(
    HttpStatus.FORBIDDEN,
    'EMAIL_NOT_VERIFIED',
    'Verifica tu email para continuar con tu búsqueda.',
  );
