import type {
  ItemLocation,
  ItemProblem,
  ListFormat,
  ListStatus,
  VersionSearchStatus,
} from '@/lib/api/types';

export const LIST_STATUS_LABELS: Record<ListStatus, string> = {
  UPLOADED: 'Recibida',
  PROCESSING: 'Procesando',
  READY_FOR_REVIEW: 'Borrador para revisar',
  FAILED: 'Con error',
  CONFIRMED: 'Confirmada',
};

export const LIST_STATUS_HELP: Record<ListStatus, string> = {
  UPLOADED: 'Tu archivo está guardado y en cola para leerse.',
  PROCESSING: 'Estamos leyendo tu archivo.',
  READY_FOR_REVIEW: 'Revisa los ítems y confirma la lista completa.',
  FAILED: 'No pudimos leer el archivo, pero sigue guardado.',
  CONFIRMED: 'La lista está confirmada y solo se puede leer.',
};

export const FORMAT_LABELS: Record<ListFormat, string> = {
  XLSX: 'Planilla XLSX',
  CSV: 'Archivo CSV',
  PDF: 'PDF',
  JPG: 'Imagen JPG',
  PNG: 'Imagen PNG',
  WEBP: 'Imagen WEBP',
  TEXT: 'Texto pegado',
};

export const PROBLEM_LABELS: Record<ItemProblem, string> = {
  OPEN_REASONS: 'tiene motivos de revisión abiertos',
  MISSING_DESCRIPTION: 'falta la descripción',
  MISSING_QUANTITY: 'falta la cantidad',
};

export const VERSION_SEARCH_LABELS: Record<VersionSearchStatus, string> = {
  PENDING: 'Búsqueda en cola',
  RUNNING: 'Buscando ofertas',
  DONE: 'Resultados al día',
  PARTIAL: 'Resultados incompletos',
  FAILED: 'No se pudo buscar',
};

/** Where an item came from in the document, in plain words (HU-018). */
export function describeLocation(location: ItemLocation): string {
  switch (location.type) {
    case 'SPREADSHEET': {
      const columns =
        location.columns.length > 0
          ? `, ${location.columns.length === 1 ? 'columna' : 'columnas'} ${location.columns.join(', ')}`
          : '';
      return location.sheet
        ? `Hoja «${location.sheet}», fila ${location.row}${columns}`
        : `Fila ${location.row}${columns}`;
    }
    case 'LINE':
      return location.page
        ? `Página ${location.page}, línea ${location.line}`
        : `Línea ${location.line}`;
    case 'OCR':
      return `Página ${location.page}, zona leída de la imagen`;
  }
}

/** Decimal string from the API as shown to the user ("0.5" -> "0,5"). */
export function displayQuantity(quantity: string | null): string | null {
  return quantity === null ? null : quantity.replace('.', ',');
}

export const NO_QUANTITY = 'Sin cantidad';
export const NO_UNIT = 'Sin unidad';
export const NO_BRAND = 'Sin marca';
export const NO_CODE = 'Sin código';

export function describeBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024)
    return `${(bytes / 1024).toFixed(1).replace('.', ',')} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace('.', ',')} MB`;
}
