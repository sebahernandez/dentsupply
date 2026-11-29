import { unzipSync, type UnzipFileInfo } from 'fflate';
import { IngestionFailure } from '../domain/failures.js';
import { MAX_UNCOMPRESSED_BYTES } from '../domain/limits.js';
import type { SheetData, SheetRow } from './spreadsheet.js';

const utf8 = new TextDecoder('utf-8');

function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) =>
      safeCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/&#(\d+);/g, (_m, dec: string) =>
      safeCodePoint(Number.parseInt(dec, 10)),
    )
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/_x([0-9a-fA-F]{4})_/g, (_m, hex: string) =>
      safeCodePoint(Number.parseInt(hex, 16)),
    );
}

function safeCodePoint(code: number): string {
  try {
    return String.fromCodePoint(code);
  } catch {
    return '';
  }
}

function attributes(source: string): Record<string, string> {
  const result: Record<string, string> = {};
  for (const match of source.matchAll(/([\w:.-]+)\s*=\s*"([^"]*)"/g)) {
    result[match[1] as string] = decodeEntities(match[2] as string);
  }
  return result;
}

/** Concatenated text of every <t> in a fragment, ignoring phonetic runs. */
function textOf(fragment: string): string {
  const cleaned = fragment.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let text = '';
  for (const match of cleaned.matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)) {
    text += decodeEntities(match[1] ?? '');
  }
  return text;
}

function columnIndex(reference: string): number {
  const letters = /^[A-Za-z]+/.exec(reference)?.[0] ?? '';
  let index = 0;
  for (const letter of letters.toUpperCase()) {
    index = index * 26 + (letter.charCodeAt(0) - 64);
  }
  return index - 1;
}

export interface WorkbookSheet {
  name: string;
  path: string;
}

export class Workbook {
  private constructor(
    private readonly bytes: Uint8Array,
    readonly sheets: WorkbookSheet[],
    private readonly sharedStrings: string[],
  ) {}

  /**
   * Opens a workbook. The declared uncompressed size of ALL its entries is
   * checked first (HU-016: more than 50 MB is a decompression bomb) and only
   * the workbook index and the shared strings are inflated here.
   */
  static open(bytes: Uint8Array): Workbook {
    let total = 0;
    const guard = (file: UnzipFileInfo): void => {
      total += file.originalSize;
      if (total > MAX_UNCOMPRESSED_BYTES) {
        throw new IngestionFailure('SPREADSHEET_TOO_LARGE');
      }
    };
    let files: Record<string, Uint8Array>;
    try {
      files = unzipSync(bytes, {
        filter: (file) => {
          guard(file);
          return (
            file.name === 'xl/workbook.xml' ||
            file.name === 'xl/_rels/workbook.xml.rels' ||
            file.name === 'xl/sharedStrings.xml'
          );
        },
      });
    } catch (error) {
      if (error instanceof IngestionFailure) throw error;
      throw new IngestionFailure('FILE_CORRUPT', 'xlsx zip unreadable');
    }
    const workbookXml = files['xl/workbook.xml'];
    if (!workbookXml) throw new IngestionFailure('FILE_CORRUPT', 'no workbook');
    const relsXml = files['xl/_rels/workbook.xml.rels'];
    const targets = new Map<string, string>();
    if (relsXml) {
      for (const match of utf8
        .decode(relsXml)
        .matchAll(/<Relationship\b([^>]*?)\/?>/g)) {
        const attrs = attributes(match[1] as string);
        if (attrs.Id && attrs.Target) targets.set(attrs.Id, attrs.Target);
      }
    }
    const sheets: WorkbookSheet[] = [];
    for (const match of utf8
      .decode(workbookXml)
      .matchAll(/<sheet\b([^>]*?)\/?>/g)) {
      const attrs = attributes(match[1] as string);
      const relId = attrs['r:id'];
      const target = relId ? targets.get(relId) : undefined;
      if (!attrs.name || !target) continue;
      const path = target.startsWith('/')
        ? target.slice(1)
        : `xl/${target.replace(/^\.\//, '')}`;
      sheets.push({ name: attrs.name, path });
    }
    const sharedStrings: string[] = [];
    const sharedXml = files['xl/sharedStrings.xml'];
    if (sharedXml) {
      for (const match of utf8
        .decode(sharedXml)
        .matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)) {
        sharedStrings.push(textOf(match[1] ?? ''));
      }
    }
    return new Workbook(bytes, sheets, sharedStrings);
  }

  /** Reads one sheet's rows (cells as text, by column index). */
  readSheet(sheet: WorkbookSheet): SheetData {
    let files: Record<string, Uint8Array>;
    try {
      files = unzipSync(this.bytes, {
        filter: (file) => file.name === sheet.path,
      });
    } catch {
      throw new IngestionFailure('FILE_CORRUPT', 'sheet unreadable');
    }
    const xml = files[sheet.path];
    if (!xml) throw new IngestionFailure('FILE_CORRUPT', 'sheet missing');
    const source = utf8.decode(xml);
    const rows: SheetRow[] = [];
    let sequential = 0;
    for (const rowMatch of source.matchAll(
      /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g,
    )) {
      sequential += 1;
      const rowAttrs = attributes(rowMatch[1] as string);
      const rowNumber = Number.parseInt(rowAttrs.r ?? '', 10) || sequential;
      const cells: string[] = [];
      let nextColumn = 0;
      for (const cellMatch of (rowMatch[2] ?? '').matchAll(
        /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g,
      )) {
        const cellAttrs = attributes(cellMatch[1] as string);
        const column = cellAttrs.r ? columnIndex(cellAttrs.r) : nextColumn;
        nextColumn = column + 1;
        const value = this.cellValue(cellAttrs.t, cellMatch[2] ?? '');
        if (value === '') continue;
        while (cells.length < column) cells.push('');
        cells[column] = value;
      }
      rows.push({ rowNumber, cells });
    }
    return { name: sheet.name, rows };
  }

  private cellValue(type: string | undefined, inner: string): string {
    const raw = /<v\b[^>]*?>([\s\S]*?)<\/v>/.exec(inner)?.[1];
    switch (type) {
      case 's': {
        const index = Number.parseInt(raw ?? '', 10);
        return this.sharedStrings[index] ?? '';
      }
      case 'inlineStr':
        return textOf(/<is\b[^>]*?>([\s\S]*?)<\/is>/.exec(inner)?.[1] ?? '');
      case 'str':
        return decodeEntities(raw ?? '');
      case 'b':
        return raw === '1' ? 'VERDADERO' : raw === '0' ? 'FALSO' : '';
      case 'e':
        return '';
      default: {
        if (raw === undefined) return '';
        const number = Number(raw);
        return Number.isFinite(number) ? String(number) : decodeEntities(raw);
      }
    }
  }
}
