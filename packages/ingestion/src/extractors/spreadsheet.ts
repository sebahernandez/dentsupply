import { IngestionFailure } from '../domain/failures.js';
import { readHeaderRow, type HeaderMapping } from '../domain/header-map.js';
import { buildExtractedItem } from '../domain/item-builder.js';
import type { ExtractedItem } from '../domain/item.js';
import { MAX_ITEMS } from '../domain/limits.js';
import { readQuantityCell } from '../domain/quantity.js';
import { openReason } from '../domain/reasons.js';

/** A row of a sheet or CSV: 1-based row number and its cells by column index. */
export interface SheetRow {
  rowNumber: number;
  cells: string[];
}

export interface SheetData {
  /** Null for CSV. */
  name: string | null;
  rows: SheetRow[];
}

const HEADER_SEARCH_ROWS = 20;

export function columnLetters(index: number): string {
  let n = index + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

const hasContent = (row: SheetRow) => row.cells.some((c) => c.trim() !== '');

/** The first row (among the first non-empty ones) that reads as a header. */
export function findHeader(
  sheet: SheetData,
): { rowIndex: number; mapping: HeaderMapping } | null {
  let seen = 0;
  for (let index = 0; index < sheet.rows.length; index += 1) {
    const row = sheet.rows[index] as SheetRow;
    if (!hasContent(row)) continue;
    seen += 1;
    if (seen > HEADER_SEARCH_ROWS) break;
    const mapping = readHeaderRow(row.cells);
    if (mapping) return { rowIndex: index, mapping };
  }
  return null;
}

function joinDescription(values: string[]): string {
  const parts: string[] = [];
  for (const value of values) {
    const text = value.trim();
    if (text === '') continue;
    if (parts.some((part) => part.toLowerCase().includes(text.toLowerCase()))) {
      continue;
    }
    parts.push(text);
  }
  return parts.join(' ');
}

const rawTextOf = (row: SheetRow) =>
  row.cells
    .map((cell) => cell.trim())
    .filter((cell) => cell !== '')
    .join(' | ');

const columnsOf = (row: SheetRow) =>
  row.cells.flatMap((cell, index) =>
    cell.trim() === '' ? [] : [columnLetters(index)],
  );

/**
 * Turns the rows of one sheet into items (HU-018). With a recognizable header
 * every later row with content is an item built from the mapped columns; rows
 * above the header are kept as "probably not an item". Without a header each
 * row is kept whole and flagged. Only completely empty rows are skipped.
 */
export function extractSheetItems(
  sheet: SheetData,
  header: { rowIndex: number; mapping: HeaderMapping } | null,
): ExtractedItem[] {
  const items: ExtractedItem[] = [];
  const push = (item: ExtractedItem) => {
    items.push(item);
    if (items.length > MAX_ITEMS) throw new IngestionFailure('TOO_MANY_ITEMS');
  };

  sheet.rows.forEach((row, index) => {
    if (!hasContent(row)) return;
    const rawText = rawTextOf(row);
    const evidence = {
      rawText,
      location: {
        type: 'SPREADSHEET' as const,
        sheet: sheet.name,
        row: row.rowNumber,
        columns: columnsOf(row),
      },
    };

    if (header === null) {
      push(
        buildExtractedItem({
          description: row.cells
            .map((cell) => cell.trim())
            .filter(Boolean)
            .join(' '),
          quantity: null,
          quantityIssue: null,
          unitText: null,
          brand: null,
          code: null,
          evidence,
          extraReasons: [openReason('UNRECOGNIZED_ROW')],
          skipQuantityReason: true,
        }),
      );
      return;
    }
    if (index < header.rowIndex) {
      push(
        buildExtractedItem({
          description: rawText.replace(/ \| /g, ' '),
          quantity: null,
          quantityIssue: null,
          unitText: null,
          brand: null,
          code: null,
          evidence,
          forceNonItem: true,
        }),
      );
      return;
    }
    if (index === header.rowIndex) return; // the header itself is not data

    const { columns, descriptionColumns } = header.mapping;
    const cellAt = (field: 'quantity' | 'unit' | 'brand' | 'code') => {
      for (const [col, mapped] of columns) {
        if (mapped === field) return row.cells[col] ?? '';
      }
      return '';
    };
    const description = joinDescription(
      descriptionColumns.map((col) => row.cells[col] ?? ''),
    );
    const quantityText = cellAt('quantity');
    const reading = readQuantityCell(quantityText);
    const unitCell = cellAt('unit').trim();
    const repeatedHeader = readHeaderRow(row.cells) !== null;

    push(
      buildExtractedItem({
        description,
        quantity: reading.kind === 'OK' ? reading.value : null,
        quantityIssue: reading.kind === 'AMBIGUOUS' ? 'AMBIGUOUS' : 'MISSING',
        ambiguousText:
          reading.kind === 'AMBIGUOUS' ? reading.originalText : null,
        unitText:
          unitCell !== ''
            ? unitCell
            : reading.kind === 'OK'
              ? reading.unitText
              : null,
        brand: cellAt('brand'),
        code: cellAt('code'),
        evidence,
        nonItemText: description !== '' ? description : rawText,
        forceNonItem: repeatedHeader,
      }),
    );
  });
  return items;
}
