import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { Worker as TesseractWorker } from 'tesseract.js';
import { TransientIngestionError } from '../domain/failures.js';
import { readImageSize } from '../domain/image-size.js';
import type { OcrEngine, OcrLine, OcrPage } from '../ports/index.js';

const require = createRequire(import.meta.url);

/** Folder with spa.traineddata.gz shipped by @tesseract.js-data/spa. */
export function defaultSpanishDataPath(): string {
  return join(
    dirname(require.resolve('@tesseract.js-data/spa/package.json')),
    '4.0.0_best_int',
  );
}

export interface TesseractEngineOptions {
  /** Folder with `<lang>.traineddata.gz`. Defaults to the bundled Spanish data. */
  langPath?: string;
  language?: string;
}

interface TesseractWord {
  text: string;
  confidence: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}
interface TesseractLine {
  text: string;
  bbox: { x0: number; y0: number; x1: number; y1: number };
  words: TesseractWord[];
}

/**
 * OcrEngine on Tesseract compiled to WebAssembly (tesseract.js), running in a
 * worker thread of this process with the Spanish model from node_modules: no
 * system binary, no network, and the images never leave the server
 * (docs/DECISIONS.md, 27-11-2026). One worker is reused between images and
 * recreated after a timeout or crash.
 */
export class TesseractOcrEngine implements OcrEngine {
  private worker: Promise<TesseractWorker> | null = null;

  constructor(private readonly options: TesseractEngineOptions = {}) {}

  private start(): Promise<TesseractWorker> {
    this.worker ??= (async () => {
      try {
        const { createWorker } = await import('tesseract.js');
        return await createWorker(this.options.language ?? 'spa', 1, {
          langPath: this.options.langPath ?? defaultSpanishDataPath(),
          gzip: true,
          cacheMethod: 'none',
        });
      } catch (error) {
        this.worker = null;
        throw new TransientIngestionError('OCR engine failed to start', {
          cause: error,
        });
      }
    })();
    return this.worker;
  }

  async recognize(
    image: Uint8Array,
    options: { signal?: AbortSignal } = {},
  ): Promise<OcrPage> {
    const worker = await this.start();
    const signal = options.signal;
    signal?.throwIfAborted();

    let onAbort: (() => void) | undefined;
    const aborted = new Promise<never>((_resolve, reject) => {
      onAbort = () => {
        // The WASM job cannot be interrupted: drop the worker.
        void this.reset();
        reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
    });
    try {
      const result = await Promise.race([
        worker.recognize(Buffer.from(image), {}, { blocks: true }),
        aborted,
      ]);
      const data = result.data as unknown as {
        blocks?: { paragraphs: { lines: TesseractLine[] }[] }[] | null;
      };
      const lines: OcrLine[] = [];
      let width = 0;
      let height = 0;
      for (const block of data.blocks ?? []) {
        for (const paragraph of block.paragraphs) {
          for (const line of paragraph.lines) {
            lines.push({
              text: line.text.trim(),
              box: { ...line.bbox },
              words: line.words.map((word) => ({
                text: word.text,
                confidence: word.confidence,
                box: { ...word.bbox },
              })),
            });
            width = Math.max(width, line.bbox.x1);
            height = Math.max(height, line.bbox.y1);
          }
        }
      }
      const size = readImageSize(image);
      return {
        width: size?.width ?? width,
        height: size?.height ?? height,
        lines,
      };
    } finally {
      if (onAbort) signal?.removeEventListener('abort', onAbort);
    }
  }

  private async reset(): Promise<void> {
    const current = this.worker;
    this.worker = null;
    if (current) await (await current).terminate().catch(() => undefined);
  }

  async close(): Promise<void> {
    await this.reset();
  }
}
