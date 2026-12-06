import { foldKey } from './fold.js';
import {
  decodeCsvBytes,
  detectDelimiter,
  parseDelimited,
  type CsvDelimiter,
} from './csv.js';

/** Template fields (docs/pilot/plantilla-catalogo-proveedor.csv). */
export const TEMPLATE_FIELDS = [
  'codigo_interno',
  'nombre_producto',
  'marca',
  'precio_por_envase',
  'incluye_iva',
  'stock',
  'codigo_barras_ean',
  'codigo_fabricante',
  'sku',
  'url_producto',
] as const;

export type TemplateField = (typeof TEMPLATE_FIELDS)[number];

/** Template field -> FILE_IMPORT key. */
const TARGET_KEY: Record<TemplateField, string> = {
  codigo_interno: 'id',
  nombre_producto: 'title',
  marca: 'brand',
  precio_por_envase: 'price',
  incluye_iva: 'priceIncludesTax',
  stock: 'stock',
  codigo_barras_ean: 'gtin',
  codigo_fabricante: 'manufacturerCode',
  sku: 'sku',
  url_producto: 'url',
};

export class CsvConvertError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CsvConvertError';
  }
}

export interface ConvertOptions {
  /** Source header -> template field. Merged over the template headers. */
  map?: Record<string, string>;
  /** Auto-detected (comma or semicolon) when omitted. */
  delimiter?: CsvDelimiter;
  currency?: string;
  complete?: boolean;
}

export interface ConvertSummary {
  delimiter: CsvDelimiter;
  rows: number;
  emitted: number;
  missingId: number;
  missingTitle: number;
  unmappedHeaders: string[];
}

export type ImportItem = Record<string, string | boolean>;

export interface ConvertResult {
  output: { complete: boolean; items: ImportItem[] };
  summary: ConvertSummary;
}

const isTemplateField = (value: string): value is TemplateField =>
  (TEMPLATE_FIELDS as readonly string[]).includes(value);

/** Si/Sí/S/true/1 -> true; No/N/false/0 -> false; anything else -> unknown. */
export function parseTaxFlag(raw: string): boolean | undefined {
  const key = foldKey(raw);
  if (['si', 's', 'true', '1'].includes(key)) return true;
  if (['no', 'n', 'false', '0'].includes(key)) return false;
  return undefined;
}

/** Parses the `--delimiter` option value (`,`, `;`, `tab`). */
export function parseDelimiterOption(value: string): CsvDelimiter {
  if (value === ',' || value === ';') return value;
  if (value === 'tab' || value === '\\t' || value === '\t') return '\t';
  throw new CsvConvertError(`Unsupported delimiter "${value}": use , ; or tab`);
}

/** Validates a header map loaded from JSON: { "<source header>": "<field>" }. */
export function parseHeaderMap(value: unknown): Record<string, string> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new CsvConvertError(
      'The map file must be a JSON object: { "<source header>": "<template field>" }',
    );
  }
  const map: Record<string, string> = {};
  for (const [header, field] of Object.entries(value)) {
    if (typeof field !== 'string' || !isTemplateField(field)) {
      throw new CsvConvertError(
        `Map entry "${header}" targets an unknown field. Allowed: ${TEMPLATE_FIELDS.join(', ')}`,
      );
    }
    map[header] = field;
  }
  return map;
}

/**
 * Converts supplier CSV bytes to the FILE_IMPORT shape.
 *
 * Values are passed through as trimmed raw strings; in particular prices are
 * never cleaned or reinterpreted, so the ingestion price rule decides.
 * Empty cells are omitted. Rows without an id are still emitted so ingestion
 * records them as INVALID (traceable).
 */
export function convertCsv(
  bytes: Uint8Array,
  options: ConvertOptions = {},
): ConvertResult {
  const text = decodeCsvBytes(bytes);
  const delimiter = options.delimiter ?? detectDelimiter(text);
  const currency = (options.currency ?? 'CLP').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) {
    throw new CsvConvertError(`Invalid currency "${options.currency}"`);
  }
  const records = parseDelimited(text, delimiter);
  const [headerRow, ...dataRows] = records;
  if (!headerRow || headerRow.every((cell) => cell.trim() === '')) {
    throw new CsvConvertError('The file has no header row');
  }

  // Folded source header -> field. Template names always work; the map wins.
  const lookup = new Map<string, TemplateField>();
  for (const field of TEMPLATE_FIELDS) lookup.set(foldKey(field), field);
  for (const [header, field] of Object.entries(options.map ?? {})) {
    if (!isTemplateField(field)) {
      throw new CsvConvertError(`Map entry "${header}" targets "${field}"`);
    }
    lookup.set(foldKey(header), field);
  }

  const columns: (TemplateField | null)[] = [];
  const unmappedHeaders: string[] = [];
  const claimed = new Map<TemplateField, string>();
  headerRow.forEach((cell, index) => {
    const header = cell.trim();
    const field =
      foldKey(header) === '' ? undefined : lookup.get(foldKey(header));
    if (!field) {
      columns[index] = null;
      if (header !== '') unmappedHeaders.push(header);
      return;
    }
    const previous = claimed.get(field);
    if (previous !== undefined) {
      throw new CsvConvertError(
        `Columns "${previous}" and "${header}" both map to ${field}`,
      );
    }
    claimed.set(field, header);
    columns[index] = field;
  });
  for (const required of ['codigo_interno', 'nombre_producto'] as const) {
    if (!claimed.has(required)) {
      throw new CsvConvertError(
        `No column maps to ${required}; provide it in the file or with --map`,
      );
    }
  }

  const items: ImportItem[] = [];
  let rows = 0;
  let missingId = 0;
  let missingTitle = 0;
  for (const cells of dataRows) {
    if (cells.every((cell) => cell.trim() === '')) continue;
    rows += 1;
    const values: Partial<Record<TemplateField, string>> = {};
    columns.forEach((field, index) => {
      const value = (cells[index] ?? '').trim();
      if (field && value !== '') values[field] = value;
    });
    if (values.codigo_interno === undefined) missingId += 1;
    if (values.nombre_producto === undefined) missingTitle += 1;

    const item: ImportItem = {};
    for (const field of TEMPLATE_FIELDS) {
      const value = values[field];
      if (value === undefined) continue;
      if (field === 'incluye_iva') {
        const flag = parseTaxFlag(value);
        if (flag !== undefined) item[TARGET_KEY[field]] = flag;
        continue;
      }
      item[TARGET_KEY[field]] = value;
    }
    item.currency = currency;
    items.push(item);
  }

  return {
    output: { complete: options.complete ?? true, items },
    summary: {
      delimiter,
      rows,
      emitted: items.length,
      missingId,
      missingTitle,
      unmappedHeaders,
    },
  };
}
