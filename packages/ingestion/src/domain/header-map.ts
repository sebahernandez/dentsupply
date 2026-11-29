import { foldKey } from '@dentsupply/catalog';

export type ColumnField =
  'description' | 'quantity' | 'unit' | 'brand' | 'code';

/**
 * Header vocabulary (HU-018), already folded (no accents, lowercase, single
 * spaces). A header matches when it equals a synonym or when one of its words
 * is a head word ("Cantidad solicitada" -> quantity). Priority decides when a
 * header has several head words ("Código producto" -> code).
 */
const SYNONYMS: Record<ColumnField, string[]> = {
  code: [
    'codigo',
    'cod',
    'sku',
    'ref',
    'referencia',
    'ean',
    'gtin',
    'n parte',
    'nro parte',
    'numero de parte',
    'part number',
    'codigo de barras',
  ],
  quantity: [
    'cantidad',
    'cant',
    'qty',
    'cantidades',
    'unidades',
    'unds',
    'uds',
    'cantidad solicitada',
    'cantidad requerida',
    'cantidad pedida',
    'pedido',
    'solicitado',
  ],
  unit: [
    'unidad',
    'un',
    'u m',
    'um',
    'unidad de medida',
    'medida',
    'presentacion',
    'formato',
    'envase',
  ],
  brand: ['marca', 'fabricante', 'laboratorio', 'brand', 'proveedor marca'],
  description: [
    'producto',
    'productos',
    'descripcion',
    'detalle',
    'articulo',
    'articulos',
    'item',
    'items',
    'insumo',
    'insumos',
    'nombre',
    'material',
    'materiales',
    'glosa',
    'nombre producto',
    'descripcion producto',
    'descripcion del producto',
    'nombre del producto',
    'producto insumo',
    'detalle del pedido',
  ],
};

const PRIORITY: ColumnField[] = [
  'code',
  'quantity',
  'unit',
  'brand',
  'description',
];

/** Words that make a header cell of a field when they appear in it. */
const HEAD_WORDS: Record<ColumnField, string[]> = {
  code: ['codigo', 'cod', 'sku', 'ean', 'gtin', 'referencia'],
  quantity: ['cantidad', 'cant', 'qty', 'unidades'],
  unit: ['unidad', 'um'],
  brand: ['marca', 'fabricante'],
  description: [
    'producto',
    'productos',
    'descripcion',
    'detalle',
    'articulo',
    'insumo',
    'insumos',
    'item',
    'nombre',
  ],
};

/** The field a header cell stands for, or null when it is not recognizable. */
export function matchHeader(
  cell: string | null | undefined,
): ColumnField | null {
  const folded = foldKey(cell ?? '');
  if (folded === '' || folded.length > 60) return null;
  for (const field of PRIORITY) {
    if (SYNONYMS[field].includes(folded)) return field;
  }
  const words = folded.split(' ');
  for (const field of PRIORITY) {
    if (words.some((word) => HEAD_WORDS[field].includes(word))) return field;
  }
  return null;
}

export interface HeaderMapping {
  /** Column index (0-based) -> field. The first column of a field wins. */
  columns: Map<number, ColumnField>;
  /** All the columns of fields that allow several (description). */
  descriptionColumns: number[];
}

/**
 * Reads a row as a header row. It is one when its cells name a description
 * column, or at least two recognizable columns, so that a data row such as
 * ["Guantes", "3"] is never mistaken for one.
 */
export function readHeaderRow(cells: readonly string[]): HeaderMapping | null {
  const columns = new Map<number, ColumnField>();
  const seen = new Set<ColumnField>();
  const descriptionColumns: number[] = [];
  cells.forEach((cell, index) => {
    const field = matchHeader(cell);
    if (field === null) return;
    if (field === 'description') {
      descriptionColumns.push(index);
      if (!seen.has('description')) {
        seen.add('description');
        columns.set(index, 'description');
      }
      return;
    }
    if (seen.has(field)) return;
    seen.add(field);
    columns.set(index, field);
  });
  const recognized = seen.size;
  const nonEmpty = cells.filter((cell) => cell.trim() !== '').length;
  if (recognized === 0) return null;
  // A single recognizable cell only counts when it is the description column
  // and the row has no other content that would make it a product line.
  if (recognized === 1 && !(seen.has('description') && nonEmpty <= 2)) {
    return null;
  }
  // A row whose recognized cells are a minority of long product-like text is
  // data ("Producto 1 de la lista" matches 'producto'): require short cells.
  const recognizedCells = [...columns.keys(), ...descriptionColumns].map(
    (index) => cells[index] ?? '',
  );
  if (recognizedCells.some((cell) => cell.trim().length > 40)) return null;
  return { columns, descriptionColumns };
}

const HEADER_VOCABULARY = new Set(
  (Object.values(SYNONYMS).flat() as string[])
    .flatMap((entry) => entry.split(' '))
    .concat(Object.values(HEAD_WORDS).flat()),
);

/**
 * True when every word of a text line is header vocabulary ("Producto
 * Cantidad Unidad"): a repeated header inside pasted text or OCR output.
 */
export function looksLikeHeaderLine(text: string): boolean {
  const words = foldKey(text).split(' ').filter(Boolean);
  if (words.length < 2) return false;
  return words.every((word) => HEADER_VOCABULARY.has(word));
}
