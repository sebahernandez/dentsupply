import { HttpStatus, NotFoundException } from '@nestjs/common';
import { SourceRegistryError } from '@dentsupply/catalog';
import { apiError } from '../../identity/http/api-error.js';

const MESSAGES: Record<string, { status: HttpStatus; message: string }> = {
  INVALID_DOMAIN: {
    status: HttpStatus.BAD_REQUEST,
    message:
      'El dominio debe ser una dirección https de un sitio (sin credenciales ni dirección IP).',
  },
  INVALID_INPUT: {
    status: HttpStatus.BAD_REQUEST,
    message: 'Los datos de la fuente no son válidos.',
  },
  DOMAIN_ALREADY_REGISTERED: {
    status: HttpStatus.CONFLICT,
    message: 'Ya existe una fuente pública para ese dominio.',
  },
  NOT_PUBLIC_SOURCE: {
    status: HttpStatus.CONFLICT,
    message: 'Solo las fuentes públicas necesitan evidencia de permiso.',
  },
  INVALID_STATE: {
    status: HttpStatus.CONFLICT,
    message: 'La fuente no está en un estado que permita esta acción.',
  },
  REASON_REQUIRED: {
    status: HttpStatus.BAD_REQUEST,
    message: 'El motivo es obligatorio (entre 3 y 500 caracteres).',
  },
  EVIDENCE_REQUIRED: {
    status: HttpStatus.CONFLICT,
    message:
      'Una fuente pública solo se reanuda con evidencia de permiso vigente: registra primero la verificación.',
  },
  EVIDENCE_IN_FUTURE: {
    status: HttpStatus.BAD_REQUEST,
    message: 'La fecha de verificación no puede ser futura.',
  },
  INVALID_URL: {
    status: HttpStatus.BAD_REQUEST,
    message:
      'Todas las URLs deben ser https y estar en el dominio exacto de la fuente (sin credenciales ni puerto).',
  },
  TOO_MANY_URLS: {
    status: HttpStatus.BAD_REQUEST,
    message: 'La lista no puede superar las 5.000 URLs.',
  },
  EVIDENCE_TOO_OLD: {
    status: HttpStatus.BAD_REQUEST,
    message:
      'La evidencia de términos de uso debe haberse verificado en los últimos 90 días.',
  },
};

/** Maps registry errors to HTTP errors; anything else is rethrown. */
export function toHttpError(error: unknown): unknown {
  if (!(error instanceof SourceRegistryError)) return error;
  if (
    error.code === 'SOURCE_NOT_FOUND' ||
    error.code === 'SUPPLIER_NOT_FOUND'
  ) {
    return new NotFoundException();
  }
  const mapped = MESSAGES[error.code];
  return mapped ? apiError(mapped.status, error.code, mapped.message) : error;
}

export async function mapSourceErrors<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw toHttpError(error);
  }
}
