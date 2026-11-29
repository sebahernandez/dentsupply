import { randomBytes } from 'node:crypto';

/**
 * Why a list ended in FAILED (HU-017, HU-023). The messages are what the owner
 * reads: plain language, never a stack trace or a library message.
 */
export const FAILURE_MESSAGES = {
  FILE_CORRUPT:
    'El archivo está dañado o incompleto. Puedes subir otro archivo o cargar los ítems a mano.',
  FILE_PROTECTED:
    'El archivo está protegido con contraseña. Quita la protección y súbelo de nuevo, o carga los ítems a mano.',
  FILE_UNREADABLE:
    'No pudimos leer el archivo. Puedes volver a intentarlo o cargar los ítems a mano.',
  NO_ITEMS_FOUND:
    'No encontramos ítems en el archivo. Puedes subir otro archivo o cargar los ítems a mano.',
  SPREADSHEET_TOO_LARGE:
    'La planilla es demasiado grande al descomprimirla (máximo 50 MB). Divídela y vuelve a subirla, o carga los ítems a mano.',
  PDF_TOO_MANY_PAGES:
    'El PDF tiene más de 20 páginas. Divídelo y vuelve a subirlo, o carga los ítems a mano.',
  IMAGE_TOO_LARGE:
    'La imagen es demasiado grande (máximo 40 megapíxeles). Reduce su tamaño y vuelve a subirla, o carga los ítems a mano.',
  TOO_MANY_ITEMS:
    'La lista tiene más de 500 ítems. Divídela en listas más pequeñas, o carga los ítems a mano.',
  PROCESSING_TIMEOUT:
    'La lectura del archivo tardó demasiado y se detuvo. Puedes volver a intentarlo o cargar los ítems a mano.',
  STORAGE_UNAVAILABLE:
    'No pudimos acceder al archivo en este momento. Vuelve a intentarlo en unos minutos.',
} as const;

export type FailureCode = keyof typeof FAILURE_MESSAGES;

export const failureMessage = (code: string): string =>
  (FAILURE_MESSAGES as Record<string, string>)[code] ??
  FAILURE_MESSAGES.FILE_UNREADABLE;

/** A failure that retrying the same file cannot fix. */
export class IngestionFailure extends Error {
  constructor(
    readonly code: FailureCode,
    /** Internal detail for logs only; never shown to the owner. */
    detail?: string,
  ) {
    super(detail ?? code);
    this.name = 'IngestionFailure';
  }
}

/**
 * A failure of the environment (object storage, OCR engine) that is worth
 * retrying with backoff (HU-017: "error transitorio").
 */
export class TransientIngestionError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'TransientIngestionError';
  }
}

/** The owner deleted the list (or another run took it over) while it ran. */
export class ProcessingCancelled extends Error {
  constructor() {
    super('processing cancelled');
    this.name = 'ProcessingCancelled';
  }
}

const REFERENCE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

/** Short support reference shown with a failure, e.g. LST-7K2M9QXD. */
export function newReferenceCode(): string {
  const bytes = randomBytes(8);
  let code = '';
  for (const byte of bytes) {
    code += REFERENCE_ALPHABET[byte % REFERENCE_ALPHABET.length];
  }
  return `LST-${code}`;
}
