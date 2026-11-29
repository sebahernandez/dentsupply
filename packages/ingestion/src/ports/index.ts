/**
 * Ports of the ingestion pipeline. The domain and the extractors depend on
 * these interfaces only; Tesseract, pdf.js and S3 are adapters (see
 * infrastructure/). Unit tests use fakes at this boundary.
 */

// ---------------------------------------------------------------- OCR (HU-018)

export interface OcrBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface OcrWord {
  text: string;
  /** 0..100. */
  confidence: number;
  box: OcrBox;
}

export interface OcrLine {
  text: string;
  box: OcrBox;
  words: OcrWord[];
}

export interface OcrPage {
  width: number;
  height: number;
  lines: OcrLine[];
}

export interface OcrEngine {
  /**
   * Reads one image (PNG, JPEG or WEBP bytes) in Spanish, entirely locally.
   * It rejects with TransientIngestionError when the engine itself is
   * unavailable, and with an ordinary Error when the image cannot be read.
   */
  recognize(
    image: Uint8Array,
    options?: { signal?: AbortSignal },
  ): Promise<OcrPage>;
  close(): Promise<void>;
}

// ------------------------------------------------------------------------ PDF

export class PdfPasswordError extends Error {
  constructor() {
    super('pdf requires a password');
    this.name = 'PdfPasswordError';
  }
}

export class PdfCorruptError extends Error {
  constructor(message = 'pdf is corrupt') {
    super(message);
    this.name = 'PdfCorruptError';
  }
}

export interface PdfDocumentHandle {
  pageCount: number;
  /** Selectable text of a page (1-based), one entry per visual line. */
  readTextLines(page: number): Promise<string[]>;
  /** Rasterizes a page to PNG bytes for OCR. */
  renderPng(page: number, scale: number): Promise<Uint8Array>;
  close(): Promise<void>;
}

export interface PdfReader {
  /**
   * Opens a document. Rejects with PdfPasswordError when it needs a password
   * and with PdfCorruptError when it cannot be parsed.
   */
  open(bytes: Uint8Array): Promise<PdfDocumentHandle>;
}

// -------------------------------------------------------------------- Storage

export interface SignedUrlOptions {
  expiresInSeconds: number;
  /** Suggested download name (Content-Disposition). */
  filename?: string;
  contentType?: string;
}

/** Private object storage (S3 compatible). Keys are opaque to the callers. */
export interface ObjectStorage {
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  /** Rejects with ObjectNotFoundError when the key does not exist. */
  get(key: string): Promise<Uint8Array>;
  /** Idempotent: deleting a missing key succeeds. */
  delete(key: string): Promise<void>;
  signedDownloadUrl(key: string, options: SignedUrlOptions): Promise<string>;
}

export class ObjectNotFoundError extends Error {
  constructor(readonly key: string) {
    super('object not found');
    this.name = 'ObjectNotFoundError';
  }
}

// ----------------------------------------------------------------- Extraction

export interface ExtractionContext {
  signal?: AbortSignal;
  /**
   * Called between units of work (a page, a batch of rows). It throws when the
   * run was cancelled or timed out, and records progress when given.
   */
  checkpoint(progress?: {
    done: number;
    total: number;
    unit: 'pages' | 'rows';
  }): Promise<void>;
}

export const noopContext: ExtractionContext = {
  checkpoint: () => Promise.resolve(),
};
