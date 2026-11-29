import {
  IngestionFailure,
  ProcessingCancelled,
  TransientIngestionError,
} from '../domain/failures.js';
import type { ListFileFormat } from '../domain/file-format.js';
import { readImageSize } from '../domain/image-size.js';
import { flagPossibleDuplicates } from '../domain/item-builder.js';
import type {
  ExtractedItem,
  ExtractionNotice,
  ExtractionResult,
  ExtractionWarning,
} from '../domain/item.js';
import {
  MAX_IMAGE_PIXELS,
  MAX_ITEMS,
  MAX_PDF_PAGES,
} from '../domain/limits.js';
import {
  PdfCorruptError,
  PdfPasswordError,
  type ExtractionContext,
  type OcrEngine,
  type PdfReader,
  noopContext,
} from '../ports/index.js';
import { readCsv } from './csv.js';
import { itemsFromOcrPage } from './ocr.js';
import {
  extractSheetItems,
  findHeader,
  type SheetData,
} from './spreadsheet.js';
import { extractTextItems, itemFromLine } from './text.js';
import { Workbook } from './xlsx.js';

export interface ExtractorDeps {
  ocr: OcrEngine;
  pdf: PdfReader;
}

/** Scale used to rasterize scanned PDF pages for OCR (about 150-200 dpi). */
const PDF_RENDER_SCALE = 2;

/**
 * Extracts the items of a stored list, with deterministic rules or local OCR
 * only (HU-018): nothing here talks to an external service. Limits are checked
 * before any heavy work (HU-016): decompressed size, pages, megapixels and
 * item count.
 */
export async function extractList(
  input: { format: ListFileFormat; bytes: Uint8Array },
  deps: ExtractorDeps,
  ctx: ExtractionContext = noopContext,
): Promise<ExtractionResult> {
  let result: ExtractionResult;
  switch (input.format) {
    case 'TEXT':
      result = {
        items: extractTextItems(new TextDecoder('utf-8').decode(input.bytes)),
        warnings: [],
        notices: [],
      };
      break;
    case 'CSV': {
      const sheet = readCsv(input.bytes);
      result = {
        items: extractSheetItems(sheet, findHeader(sheet)),
        warnings: [],
        notices: [],
      };
      break;
    }
    case 'XLSX':
      result = await extractXlsx(input.bytes, ctx);
      break;
    case 'PDF':
      result = await extractPdf(input.bytes, deps, ctx);
      break;
    case 'JPG':
    case 'PNG':
    case 'WEBP':
      result = await extractImage(input.bytes, deps.ocr, ctx);
      break;
  }

  if (result.items.length > MAX_ITEMS) {
    throw new IngestionFailure('TOO_MANY_ITEMS');
  }
  if (result.items.length === 0 && result.warnings.length === 0) {
    throw new IngestionFailure('NO_ITEMS_FOUND');
  }
  flagPossibleDuplicates(result.items);
  return result;
}

async function extractXlsx(
  bytes: Uint8Array,
  ctx: ExtractionContext,
): Promise<ExtractionResult> {
  const workbook = Workbook.open(bytes);
  const notices: ExtractionNotice[] = [];
  const skipped: SheetData[] = [];
  let chosen: {
    sheet: SheetData;
    header: ReturnType<typeof findHeader>;
  } | null = null;

  for (const entry of workbook.sheets) {
    await ctx.checkpoint();
    if (chosen) {
      notices.push({
        code: 'SHEET_IGNORED',
        sheet: entry.name,
        reason: 'NOT_FIRST_RECOGNIZABLE_SHEET',
      });
      continue;
    }
    const sheet = workbook.readSheet(entry);
    const header = findHeader(sheet);
    if (header) chosen = { sheet, header };
    else skipped.push(sheet);
  }

  if (!chosen) {
    // No sheet has recognizable headers: keep the first sheet that has any
    // content, row by row, and report the rest as ignored.
    const index = skipped.findIndex((sheet) =>
      sheet.rows.some((row) => row.cells.some((cell) => cell.trim() !== '')),
    );
    if (index >= 0) {
      chosen = { sheet: skipped[index] as SheetData, header: null };
      skipped.splice(index, 1);
    }
  }
  for (const sheet of skipped) {
    notices.unshift({
      code: 'SHEET_IGNORED',
      sheet: sheet.name ?? '',
      reason: 'NO_RECOGNIZABLE_HEADERS',
    });
  }
  const items = chosen ? extractSheetItems(chosen.sheet, chosen.header) : [];
  return { items, warnings: [], notices };
}

async function extractImage(
  bytes: Uint8Array,
  ocr: OcrEngine,
  ctx: ExtractionContext,
): Promise<ExtractionResult> {
  const size = readImageSize(bytes);
  if (!size)
    throw new IngestionFailure('FILE_CORRUPT', 'unreadable image header');
  if (size.width * size.height > MAX_IMAGE_PIXELS) {
    throw new IngestionFailure('IMAGE_TOO_LARGE');
  }
  await ctx.checkpoint({ done: 0, total: 1, unit: 'pages' });
  let page;
  try {
    page = await ocr.recognize(bytes, ctx.signal ? { signal: ctx.signal } : {});
  } catch (error) {
    rethrowControl(error);
    throw new IngestionFailure('FILE_CORRUPT', 'image could not be decoded');
  }
  await ctx.checkpoint({ done: 1, total: 1, unit: 'pages' });
  return { items: itemsFromOcrPage(page, 1), warnings: [], notices: [] };
}

async function extractPdf(
  bytes: Uint8Array,
  deps: ExtractorDeps,
  ctx: ExtractionContext,
): Promise<ExtractionResult> {
  let document;
  try {
    document = await deps.pdf.open(bytes);
  } catch (error) {
    if (error instanceof PdfPasswordError) {
      throw new IngestionFailure('FILE_PROTECTED');
    }
    if (error instanceof PdfCorruptError) {
      throw new IngestionFailure('FILE_CORRUPT', 'pdf unreadable');
    }
    rethrowControl(error);
    throw new IngestionFailure('FILE_CORRUPT', 'pdf unreadable');
  }
  try {
    if (document.pageCount > MAX_PDF_PAGES) {
      throw new IngestionFailure('PDF_TOO_MANY_PAGES');
    }
    const items: ExtractedItem[] = [];
    const warnings: ExtractionWarning[] = [];
    let failedPages = 0;
    for (let page = 1; page <= document.pageCount; page += 1) {
      await ctx.checkpoint({
        done: page - 1,
        total: document.pageCount,
        unit: 'pages',
      });
      try {
        const lines = await document.readTextLines(page);
        if (lines.some((line) => line.trim() !== '')) {
          let lineNumber = 0;
          for (const line of lines) {
            if (line.trim() === '') continue;
            lineNumber += 1;
            items.push(
              itemFromLine(line, { type: 'LINE', line: lineNumber, page }),
            );
          }
        } else {
          const png = await document.renderPng(page, PDF_RENDER_SCALE);
          const ocrPage = await deps.ocr.recognize(
            png,
            ctx.signal ? { signal: ctx.signal } : {},
          );
          items.push(...itemsFromOcrPage(ocrPage, page));
        }
      } catch (error) {
        rethrowControl(error);
        failedPages += 1;
        warnings.push({ code: 'UNREADABLE_PAGE', page });
      }
      if (items.length > MAX_ITEMS)
        throw new IngestionFailure('TOO_MANY_ITEMS');
    }
    await ctx.checkpoint({
      done: document.pageCount,
      total: document.pageCount,
      unit: 'pages',
    });
    if (document.pageCount > 0 && failedPages === document.pageCount) {
      throw new IngestionFailure('FILE_UNREADABLE', 'no page could be read');
    }
    return { items, warnings, notices: [] };
  } finally {
    await document.close().catch(() => undefined);
  }
}

/** Errors that must stop the whole run instead of degrading one page. */
function rethrowControl(error: unknown): void {
  if (
    error instanceof IngestionFailure ||
    error instanceof ProcessingCancelled ||
    error instanceof TransientIngestionError ||
    (error instanceof Error &&
      (error.name === 'AbortError' || error.name === 'TimeoutError'))
  ) {
    throw error;
  }
}
