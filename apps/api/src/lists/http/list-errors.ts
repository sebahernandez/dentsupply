import { HttpStatus, type HttpException } from '@nestjs/common';
import {
  UPLOAD_REJECTION_MESSAGES,
  type ConfirmationBlock,
  type UploadRejectionCode,
} from '@dentsupply/ingestion';
import { apiError } from '../../identity/http/api-error.js';

const UPLOAD_STATUS: Record<UploadRejectionCode, HttpStatus> = {
  FILE_EMPTY: HttpStatus.UNPROCESSABLE_ENTITY,
  FILE_TOO_LARGE: HttpStatus.PAYLOAD_TOO_LARGE,
  UNSUPPORTED_FORMAT: HttpStatus.UNSUPPORTED_MEDIA_TYPE,
  FORMAT_MISMATCH: HttpStatus.UNPROCESSABLE_ENTITY,
  MACROS_NOT_ALLOWED: HttpStatus.UNPROCESSABLE_ENTITY,
  PASSWORD_PROTECTED: HttpStatus.UNPROCESSABLE_ENTITY,
  TEXT_EMPTY: HttpStatus.UNPROCESSABLE_ENTITY,
  TEXT_TOO_LONG: HttpStatus.UNPROCESSABLE_ENTITY,
};

/** 4xx for a rejected upload: nothing was stored (HU-016). */
export const uploadRejected = (code: UploadRejectionCode): HttpException =>
  apiError(UPLOAD_STATUS[code], code, UPLOAD_REJECTION_MESSAGES[code]);

export const storageUnavailable = (): HttpException =>
  apiError(
    HttpStatus.SERVICE_UNAVAILABLE,
    'STORAGE_UNAVAILABLE',
    'No pudimos guardar el archivo en este momento. Inténtalo de nuevo en unos minutos.',
  );

export const processingInProgress = (): HttpException =>
  apiError(
    HttpStatus.CONFLICT,
    'PROCESSING_IN_PROGRESS',
    'La lista se está procesando. Espera a que termine para volver a procesarla.',
  );

export const listNotEditable = (status: string): HttpException =>
  status === 'CONFIRMED'
    ? apiError(
        HttpStatus.CONFLICT,
        'LIST_CONFIRMED',
        'La lista está confirmada y solo se puede leer. Crea una nueva versión para cambiarla.',
      )
    : apiError(
        HttpStatus.CONFLICT,
        'LIST_NOT_EDITABLE',
        'La lista se está procesando. Podrás editarla cuando termine.',
      );

export const reprocessConfirmationRequired = (counts: {
  extractedItems: number;
  editedItems: number;
  manualItems: number;
}): HttpException =>
  apiError(
    HttpStatus.CONFLICT,
    'REPROCESS_CONFIRMATION_REQUIRED',
    'Volver a procesar reemplazará los ítems extraídos, incluidos los que editaste. Los ítems que agregaste a mano se conservan. Confirma para continuar.',
    counts,
  );

export const notFailed = (): HttpException =>
  apiError(
    HttpStatus.CONFLICT,
    'LIST_NOT_FAILED',
    'Solo una lista con error puede continuar con carga manual.',
  );

export const itemChanged = (current: unknown): HttpException =>
  apiError(
    HttpStatus.CONFLICT,
    'ITEM_CHANGED',
    'Este ítem cambió desde que lo abriste. Revisa la versión actual antes de volver a guardar.',
    { current },
  );

export const noOriginal = (): HttpException =>
  apiError(
    HttpStatus.CONFLICT,
    'NO_ORIGINAL',
    'Este ítem se agregó a mano y no tiene un original extraído.',
  );

export const reasonNotOpen = (): HttpException =>
  apiError(
    HttpStatus.CONFLICT,
    'REASON_NOT_OPEN',
    'Ese motivo de revisión ya no está abierto.',
  );

export const listNotReviewable = (): HttpException =>
  apiError(
    HttpStatus.CONFLICT,
    'LIST_NOT_REVIEWABLE',
    'Solo se puede confirmar una lista en borrador que ya terminó de procesarse.',
  );

export const alreadyConfirmed = (): HttpException =>
  apiError(
    HttpStatus.CONFLICT,
    'LIST_ALREADY_CONFIRMED',
    'La lista ya fue confirmada.',
  );

export const confirmationBlocked = (
  block: ConfirmationBlock,
): HttpException => {
  if (block.code === 'LIST_EMPTY') {
    return apiError(
      HttpStatus.CONFLICT,
      'LIST_EMPTY',
      'La lista no tiene ítems. Agrega al menos uno para confirmarla.',
    );
  }
  const n = block.pendingCount;
  return apiError(
    HttpStatus.CONFLICT,
    'CONFIRMATION_BLOCKED',
    n === 1
      ? 'Falta resolver 1 pendiente antes de confirmar la lista.'
      : `Faltan resolver ${n} pendientes antes de confirmar la lista.`,
    {
      pendingCount: block.pendingCount,
      items: block.items,
      warnings: block.warnings,
    },
  );
};

export const searchInProgress = (): HttpException =>
  apiError(
    HttpStatus.CONFLICT,
    'SEARCH_IN_PROGRESS',
    'Los resultados de esta versión se están buscando. Espera a que termine para actualizarlos.',
  );
