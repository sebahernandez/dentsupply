import { unzipSync } from 'fflate';
import { MAX_FILE_BYTES, MAX_PASTED_CHARS } from './limits.js';

export type ListFileFormat =
  'XLSX' | 'CSV' | 'PDF' | 'JPG' | 'PNG' | 'WEBP' | 'TEXT';

export const FORMAT_MIME: Record<ListFileFormat, string> = {
  XLSX: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  CSV: 'text/csv',
  PDF: 'application/pdf',
  JPG: 'image/jpeg',
  PNG: 'image/png',
  WEBP: 'image/webp',
  TEXT: 'text/plain',
};

const EXTENSIONS: Record<string, ListFileFormat> = {
  xlsx: 'XLSX',
  csv: 'CSV',
  pdf: 'PDF',
  jpg: 'JPG',
  jpeg: 'JPG',
  png: 'PNG',
  webp: 'WEBP',
};

export type UploadRejectionCode =
  | 'FILE_EMPTY'
  | 'FILE_TOO_LARGE'
  | 'UNSUPPORTED_FORMAT'
  | 'FORMAT_MISMATCH'
  | 'MACROS_NOT_ALLOWED'
  | 'PASSWORD_PROTECTED'
  | 'TEXT_EMPTY'
  | 'TEXT_TOO_LONG';

export const UPLOAD_REJECTION_MESSAGES: Record<UploadRejectionCode, string> = {
  FILE_EMPTY: 'El archivo está vacío.',
  FILE_TOO_LARGE: 'El archivo supera el máximo de 10 MB.',
  UNSUPPORTED_FORMAT:
    'Formato no aceptado. Puedes subir XLSX, CSV, PDF, JPG, PNG o WEBP, o pegar el texto de tu lista.',
  FORMAT_MISMATCH:
    'El formato del archivo no es válido: su contenido no corresponde a su extensión.',
  MACROS_NOT_ALLOWED:
    'Las planillas con macros no se aceptan. Guárdala como XLSX sin macros y vuelve a subirla.',
  PASSWORD_PROTECTED:
    'No se aceptan archivos protegidos con contraseña. Quita la protección y vuelve a subirlo.',
  TEXT_EMPTY: 'El texto está vacío.',
  TEXT_TOO_LONG: 'El texto supera el máximo de 20.000 caracteres.',
};

/** A rejected upload: nothing is stored (HU-016). */
export class UploadRejected extends Error {
  constructor(readonly code: UploadRejectionCode) {
    super(UPLOAD_REJECTION_MESSAGES[code]);
    this.name = 'UploadRejected';
  }
}

export function extensionOf(filename: string): string {
  const match = /\.([A-Za-z0-9]+)$/.exec(filename.trim());
  return match ? (match[1] ?? '').toLowerCase() : '';
}

export type SniffedKind =
  'ZIP' | 'CFB' | 'PDF' | 'JPG' | 'PNG' | 'WEBP' | 'TEXT' | 'BINARY';

const startsWith = (bytes: Uint8Array, signature: number[], offset = 0) =>
  signature.every((byte, index) => bytes[offset + index] === byte);

/** The real kind of the bytes, ignoring the filename (HU-016). */
export function sniffContent(bytes: Uint8Array): SniffedKind {
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'PDF';
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return 'PNG';
  }
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'JPG';
  if (
    startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return 'WEBP';
  }
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) return 'ZIP';
  // OLE compound file: legacy .xls, or an OOXML package encrypted with a password.
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    return 'CFB';
  }
  return looksLikeText(bytes) ? 'TEXT' : 'BINARY';
}

/** Plain text: no NUL bytes and almost no control characters. */
export function looksLikeText(bytes: Uint8Array): boolean {
  const sample = bytes.subarray(0, Math.min(bytes.length, 64 * 1024));
  if (sample.length === 0) return false;
  let control = 0;
  for (const byte of sample) {
    if (byte === 0) return false;
    if (byte < 0x20 && byte !== 0x09 && byte !== 0x0a && byte !== 0x0d) {
      control += 1;
    }
  }
  return control / sample.length < 0.02;
}

export interface XlsxInspection {
  /** A real OOXML workbook (has xl/workbook.xml). */
  workbook: boolean;
  macros: boolean;
}

/**
 * Looks inside the ZIP without decompressing anything but the small content
 * types file: a workbook with a VBA project or a macro-enabled content type
 * is a macro spreadsheet.
 */
export function inspectXlsx(bytes: Uint8Array): XlsxInspection | null {
  const names: string[] = [];
  let contentTypes = '';
  try {
    const files = unzipSync(bytes, {
      filter: (file) => {
        names.push(file.name);
        return file.name === '[Content_Types].xml' && file.originalSize < 1e6;
      },
    });
    const entry = files['[Content_Types].xml'];
    if (entry) contentTypes = new TextDecoder('utf-8').decode(entry);
  } catch {
    return null;
  }
  const lower = names.map((name) => name.toLowerCase());
  return {
    workbook: lower.includes('xl/workbook.xml'),
    macros:
      lower.some((name) => name.endsWith('vbaproject.bin')) ||
      /macroEnabled|vbaProject/i.test(contentTypes),
  };
}

export interface PdfProbe {
  /** True when opening the document needs a password. */
  encrypted: boolean;
}

export interface UploadCheckDeps {
  /** Opens a PDF only to learn whether it needs a password. */
  probePdf(bytes: Uint8Array): Promise<PdfProbe>;
}

/**
 * Decides whether an uploaded file is accepted and what it really is (HU-016).
 * The extension must be an accepted one AND the content must be of that kind;
 * macro spreadsheets and password-protected files are rejected. Size limits
 * for decompression, pages and pixels apply later, when the file is processed.
 */
export async function validateUpload(
  file: { filename: string; bytes: Uint8Array },
  deps: UploadCheckDeps,
): Promise<ListFileFormat> {
  if (file.bytes.length === 0) throw new UploadRejected('FILE_EMPTY');
  if (file.bytes.length > MAX_FILE_BYTES) {
    throw new UploadRejected('FILE_TOO_LARGE');
  }
  const extension = extensionOf(file.filename);
  if (extension === 'xlsm' || extension === 'xlsb') {
    throw new UploadRejected('MACROS_NOT_ALLOWED');
  }
  const declared = EXTENSIONS[extension];
  if (!declared) throw new UploadRejected('UNSUPPORTED_FORMAT');

  const sniffed = sniffContent(file.bytes);
  switch (declared) {
    case 'XLSX': {
      if (sniffed === 'CFB') throw new UploadRejected('PASSWORD_PROTECTED');
      if (sniffed !== 'ZIP') throw new UploadRejected('FORMAT_MISMATCH');
      const inspection = inspectXlsx(file.bytes);
      if (!inspection?.workbook) throw new UploadRejected('FORMAT_MISMATCH');
      if (inspection.macros) throw new UploadRejected('MACROS_NOT_ALLOWED');
      return 'XLSX';
    }
    case 'PDF': {
      if (sniffed !== 'PDF') throw new UploadRejected('FORMAT_MISMATCH');
      const probe = await deps.probePdf(file.bytes);
      if (probe.encrypted) throw new UploadRejected('PASSWORD_PROTECTED');
      return 'PDF';
    }
    case 'JPG':
    case 'PNG':
    case 'WEBP': {
      if (sniffed !== declared) throw new UploadRejected('FORMAT_MISMATCH');
      return declared;
    }
    case 'CSV': {
      if (sniffed !== 'TEXT') throw new UploadRejected('FORMAT_MISMATCH');
      return 'CSV';
    }
    default:
      throw new UploadRejected('UNSUPPORTED_FORMAT');
  }
}

/** Pasted text: 1 to 20.000 characters with something in it (HU-016). */
export function validatePastedText(text: string): void {
  if (text.trim() === '') throw new UploadRejected('TEXT_EMPTY');
  if (text.length > MAX_PASTED_CHARS) throw new UploadRejected('TEXT_TOO_LONG');
}
