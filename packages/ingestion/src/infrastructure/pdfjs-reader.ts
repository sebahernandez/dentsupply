import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  PdfCorruptError,
  PdfPasswordError,
  type PdfDocumentHandle,
  type PdfReader,
} from '../ports/index.js';

// pdf.js is loaded on first use: the API only needs it for PDF uploads and the
// worker for PDF processing; neither pays for it at startup.
type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
let loading: Promise<PdfJs> | null = null;
const loadPdfJs = (): Promise<PdfJs> =>
  (loading ??= import('pdfjs-dist/legacy/build/pdf.mjs'));

const require = createRequire(import.meta.url);
const packageRoot = (): string =>
  dirname(require.resolve('pdfjs-dist/package.json'));
const assetUrl = (folder: string): string =>
  `${pathToFileURL(join(packageRoot(), folder)).href}/`;

interface TextItemLike {
  str: string;
  transform: number[];
  hasEOL?: boolean;
}

/** Vertical distance (in PDF units) under which two fragments share a line. */
const LINE_TOLERANCE = 3;

/**
 * Groups text fragments into visual lines: same baseline (within a tolerance),
 * left to right, top to bottom.
 */
export function groupTextLines(items: TextItemLike[]): string[] {
  const fragments = items
    .filter((item) => item.str.trim() !== '' && item.transform.length >= 6)
    .map((item) => ({
      text: item.str,
      x: item.transform[4] as number,
      y: item.transform[5] as number,
    }));
  fragments.sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: { y: number; parts: { x: number; text: string }[] }[] = [];
  for (const fragment of fragments) {
    const line = lines.find(
      (candidate) => Math.abs(candidate.y - fragment.y) <= LINE_TOLERANCE,
    );
    if (line) line.parts.push({ x: fragment.x, text: fragment.text });
    else
      lines.push({
        y: fragment.y,
        parts: [{ x: fragment.x, text: fragment.text }],
      });
  }
  return lines
    .sort((a, b) => b.y - a.y)
    .map((line) =>
      line.parts
        .sort((a, b) => a.x - b.x)
        .map((part) => part.text)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter((line) => line !== '');
}

/**
 * PdfReader backed by Mozilla's pdf.js (legacy build, no worker thread). Text
 * is read from the document; pages without text are rasterized with
 * @napi-rs/canvas so Tesseract can read them. Scripting, fonts from the
 * system and eval are disabled: the document is never executed.
 */
export class PdfJsReader implements PdfReader {
  async open(bytes: Uint8Array): Promise<PdfDocumentHandle> {
    const pdfjs = await loadPdfJs();
    const task = pdfjs.getDocument({
      // pdf.js transfers (detaches) the buffer it is given: pass a copy.
      data: new Uint8Array(bytes),
      useSystemFonts: false,
      disableFontFace: true,
      verbosity: 0,
      standardFontDataUrl: assetUrl('standard_fonts'),
      cMapUrl: assetUrl('cmaps'),
      cMapPacked: true,
      wasmUrl: assetUrl('wasm'),
    });
    let document;
    try {
      document = await task.promise;
    } catch (error) {
      await task.destroy().catch(() => undefined);
      const name = (error as { name?: string } | null)?.name;
      if (name === 'PasswordException') throw new PdfPasswordError();
      throw new PdfCorruptError(name ?? 'pdf unreadable');
    }
    return {
      pageCount: document.numPages,
      async readTextLines(pageNumber: number): Promise<string[]> {
        const page = await document.getPage(pageNumber);
        try {
          const content = await page.getTextContent();
          return groupTextLines(
            content.items.filter(
              (item): item is (typeof content.items)[number] & TextItemLike =>
                'str' in item,
            ) as TextItemLike[],
          );
        } finally {
          page.cleanup();
        }
      },
      async renderPng(pageNumber: number, scale: number): Promise<Uint8Array> {
        const page = await document.getPage(pageNumber);
        try {
          const viewport = page.getViewport({ scale });
          const { createCanvas } = await import('@napi-rs/canvas');
          const canvas = createCanvas(
            Math.ceil(viewport.width),
            Math.ceil(viewport.height),
          );
          const context = canvas.getContext('2d');
          context.fillStyle = '#ffffff';
          context.fillRect(0, 0, canvas.width, canvas.height);
          await page.render({
            canvas: canvas as unknown as HTMLCanvasElement,
            canvasContext: context as unknown as CanvasRenderingContext2D,
            viewport,
          }).promise;
          return new Uint8Array(canvas.toBuffer('image/png'));
        } finally {
          page.cleanup();
        }
      },
      async close(): Promise<void> {
        await task.destroy();
      },
    };
  }
}

/** Opens a PDF only to learn whether it needs a password (HU-016). */
export async function probePdf(
  reader: PdfReader,
  bytes: Uint8Array,
): Promise<{ encrypted: boolean }> {
  try {
    const handle = await reader.open(bytes);
    await handle.close().catch(() => undefined);
    return { encrypted: false };
  } catch (error) {
    // A broken PDF is not a protected one: it is reported when processed.
    return { encrypted: error instanceof PdfPasswordError };
  }
}
