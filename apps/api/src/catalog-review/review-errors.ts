import { HttpStatus, NotFoundException } from '@nestjs/common';
import { ReviewError } from '@dentsupply/catalog';
import { apiError } from '../identity/http/api-error.js';

const MESSAGES: Record<string, string> = {
  REASON_REQUIRED: 'El motivo es obligatorio.',
  REASON_TOO_LONG: 'El motivo es demasiado largo.',
  COMMENT_TOO_LONG: 'El comentario es demasiado largo.',
  INVALID_CORRECTION: 'La corrección no es válida.',
  VARIANT_NOT_FOUND: 'La variante no existe o no está vigente.',
  NOTHING_TO_REVERT: 'No hay una decisión manual que revertir.',
};

/** Maps domain review errors to HTTP errors; anything else is rethrown. */
export function toHttpError(error: unknown): unknown {
  if (!(error instanceof ReviewError)) return error;
  switch (error.code) {
    case 'PUBLICATION_NOT_FOUND':
      return new NotFoundException();
    case 'NOTHING_TO_REVERT':
      return apiError(
        HttpStatus.CONFLICT,
        error.code,
        MESSAGES[error.code] ?? '',
      );
    default:
      return apiError(
        HttpStatus.BAD_REQUEST,
        error.code,
        MESSAGES[error.code] ?? error.message,
      );
  }
}

/** Runs `work`, translating review errors into HTTP errors. */
export async function mapReviewErrors<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw toHttpError(error);
  }
}
