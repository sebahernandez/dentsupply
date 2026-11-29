import type { ItemReason } from './reasons.js';

/** Where an extracted item came from in the original document (HU-018). */
export type ItemLocation =
  | {
      type: 'SPREADSHEET';
      /** Null for CSV files. */
      sheet: string | null;
      /** 1-based row, counting the header row. */
      row: number;
      /** Column letters of the cells that make up the row (A, B, ...). */
      columns: string[];
    }
  | { type: 'LINE'; line: number; page?: number }
  | {
      type: 'OCR';
      page: number;
      /** Pixel box of the recognized line on the (rendered) page. */
      box: { x0: number; y0: number; x1: number; y1: number };
      pageWidth: number;
      pageHeight: number;
    };

export interface ItemEvidence {
  /** The original text, exactly as read. */
  rawText: string;
  location: ItemLocation;
}

/** HU-025 presentation derived from the description text. */
export interface ItemPresentation {
  packType: string | null;
  unitsPerPack: number | null;
  unitType: string | null;
  /** Exact decimal string in the base unit. */
  contentPerUnit: string | null;
  contentUnit: 'G' | 'ML' | 'MM' | 'UNIT' | null;
}

export const EMPTY_PRESENTATION: ItemPresentation = {
  packType: null,
  unitsPerPack: null,
  unitType: null,
  contentPerUnit: null,
  contentUnit: null,
};

/** The editable content of an item. */
export interface ItemContent {
  description: string;
  /** Exact decimal string; null when missing or ambiguous (never 1). */
  quantity: string | null;
  unit: string | null;
  brand: string | null;
  code: string | null;
  presentation: ItemPresentation;
}

/** What the extraction produced for one item; it is kept as the original. */
export interface ExtractedItem extends ItemContent {
  reasons: ItemReason[];
  evidence: ItemEvidence;
}

/** Snapshot of the extraction result, restorable by the owner (HU-020). */
export interface ExtractedSnapshot extends ItemContent {
  reasons: ItemReason[];
}

export type ListWarningCode = 'UNREADABLE_PAGE' | 'UNREADABLE_ZONE';

/** A part of the document that could not be read (HU-023). */
export interface ExtractionWarning {
  code: ListWarningCode;
  page: number | null;
}

export interface ExtractionNotice {
  code: 'SHEET_IGNORED';
  sheet: string;
  reason: 'NO_RECOGNIZABLE_HEADERS' | 'NOT_FIRST_RECOGNIZABLE_SHEET';
}

export interface ExtractionResult {
  items: ExtractedItem[];
  warnings: ExtractionWarning[];
  notices: ExtractionNotice[];
}
