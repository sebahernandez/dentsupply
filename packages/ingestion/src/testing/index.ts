import { strToU8, zipSync, type Zippable } from 'fflate';
import type { OcrEngine, OcrLine, OcrPage } from '../ports/index.js';

/** Helpers to build fixtures in tests (also used by the API e2e suite). */

const escapeXml = (text: string) =>
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const letters = (index: number): string => {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
};

export type Cell = string | number | null;

export interface SheetSpec {
  name: string;
  rows: Cell[][];
}

/**
 * Builds a minimal but valid .xlsx. Text goes through the shared strings table
 * (as Excel does) and numbers are numeric cells.
 */
export function buildXlsx(
  sheets: SheetSpec[],
  options: { macros?: boolean; extraEntries?: Zippable } = {},
): Uint8Array {
  const shared: string[] = [];
  const sharedIndex = (text: string) => {
    const found = shared.indexOf(text);
    if (found >= 0) return found;
    shared.push(text);
    return shared.length - 1;
  };
  const files: Zippable = {};
  sheets.forEach((sheet, index) => {
    const rows = sheet.rows
      .map((row, rowIndex) => {
        const cells = row
          .map((cell, colIndex) => {
            if (cell === null || cell === '') return '';
            const ref = `${letters(colIndex)}${rowIndex + 1}`;
            return typeof cell === 'number'
              ? `<c r="${ref}"><v>${cell}</v></c>`
              : `<c r="${ref}" t="s"><v>${sharedIndex(cell)}</v></c>`;
          })
          .join('');
        return cells === ''
          ? `<row r="${rowIndex + 1}"/>`
          : `<row r="${rowIndex + 1}">${cells}</row>`;
      })
      .join('');
    files[`xl/worksheets/sheet${index + 1}.xml`] = strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${rows}</sheetData></worksheet>`,
    );
  });
  files['xl/sharedStrings.xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${shared.length}" uniqueCount="${shared.length}">${shared
      .map((text) => `<si><t xml:space="preserve">${escapeXml(text)}</t></si>`)
      .join('')}</sst>`,
  );
  files['xl/workbook.xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets
      .map(
        (sheet, index) =>
          `<sheet name="${escapeXml(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`,
      )
      .join('')}</sheets></workbook>`,
  );
  files['xl/_rels/workbook.xml.rels'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets
      .map(
        (_sheet, index) =>
          `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`,
      )
      .join('')}</Relationships>`,
  );
  const contentType = options.macros
    ? 'application/vnd.ms-excel.sheet.macroEnabled.main+xml'
    : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml';
  files['[Content_Types].xml'] = strToU8(
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Override PartName="/xl/workbook.xml" ContentType="${contentType}"/></Types>`,
  );
  if (options.macros) files['xl/vbaProject.bin'] = strToU8('VBA');
  Object.assign(files, options.extraEntries);
  return zipSync(files);
}

export const utf8 = (text: string) => new TextEncoder().encode(text);
export const latin1 = (text: string) =>
  Uint8Array.from(text, (char) => char.charCodeAt(0) & 0xff);

/** An OCR line with every word at the same confidence. */
export function ocrLine(
  text: string,
  confidence = 95,
  y = 0,
  overrides: Record<string, number> = {},
): OcrLine {
  let x = 0;
  const words = text.split(' ').map((word) => {
    const box = { x0: x, y0: y, x1: x + word.length * 10, y1: y + 20 };
    x += word.length * 10 + 10;
    return { text: word, confidence: overrides[word] ?? confidence, box };
  });
  return { text, box: { x0: 0, y0: y, x1: x, y1: y + 20 }, words };
}

/** Fake OCR engine: returns the queued pages in order. */
export class FakeOcr implements OcrEngine {
  calls = 0;
  constructor(private readonly pages: (OcrPage | Error)[] = []) {}
  recognize(): Promise<OcrPage> {
    const next = this.pages[this.calls] ?? {
      width: 800,
      height: 600,
      lines: [],
    };
    this.calls += 1;
    return next instanceof Error ? Promise.reject(next) : Promise.resolve(next);
  }
  close(): Promise<void> {
    return Promise.resolve();
  }
}

export const page = (...lines: OcrLine[]): OcrPage => ({
  width: 800,
  height: 600,
  lines,
});
