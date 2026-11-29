import { PDFDocument, StandardFonts } from 'pdf-lib';
import type { PdfDocumentHandle, PdfReader } from '../../src/index.js';
export {
  FakeOcr,
  buildXlsx,
  latin1,
  ocrLine,
  page,
  utf8,
  type Cell,
  type SheetSpec,
} from '../../src/testing/index.js';

/** A PDF whose pages carry the given lines as selectable text. */
export async function buildTextPdf(pages: string[][]): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const lines of pages) {
    const page = pdf.addPage([595, 842]);
    lines.forEach((line, index) => {
      page.drawText(line, { x: 50, y: 780 - index * 24, size: 14, font });
    });
  }
  return new Uint8Array(await pdf.save());
}

/** A PDF made of page images only (a scan): no selectable text at all. */
export async function buildScannedPdf(
  pngPages: Uint8Array[],
): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  for (const bytes of pngPages) {
    const image = await pdf.embedPng(bytes);
    const page = pdf.addPage([image.width, image.height]);
    page.drawImage(image, {
      x: 0,
      y: 0,
      width: image.width,
      height: image.height,
    });
  }
  return new Uint8Array(await pdf.save());
}

/** Fake PDF reader over in-memory pages. */
export function fakePdf(
  pages: ({ text: string[] } | { scan: true } | { broken: true })[],
): PdfReader {
  return {
    open: (): Promise<PdfDocumentHandle> =>
      Promise.resolve({
        pageCount: pages.length,
        readTextLines: (n: number) => {
          const entry = pages[n - 1];
          if (entry && 'broken' in entry)
            return Promise.reject(new Error('boom'));
          return Promise.resolve(entry && 'text' in entry ? entry.text : []);
        },
        renderPng: (n: number) => {
          const entry = pages[n - 1];
          if (entry && 'broken' in entry)
            return Promise.reject(new Error('boom'));
          return Promise.resolve(new Uint8Array([1, 2, 3]));
        },
        close: () => Promise.resolve(),
      }),
  };
}

export const noPdf: PdfReader = {
  open: () => Promise.reject(new Error('no pdf expected')),
};
