/**
 * Hard limits of list ingestion (docs/DECISIONS.md, HU-016..HU-021, 27-11-2026).
 * They are constants on purpose: changing one is a product decision.
 */
export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_PASTED_CHARS = 20_000;
/** A spreadsheet that expands to more than this is a decompression bomb. */
export const MAX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;
export const MAX_PDF_PAGES = 20;
export const MAX_IMAGE_PIXELS = 40_000_000;
export const MAX_ITEMS = 500;

/** HU-018: a word read below this confidence marks its item as doubtful. */
export const OCR_CONFIDENCE_THRESHOLD = 80;

/** HU-017: total attempts (first run included) and the overall deadline. */
export const MAX_PROCESSING_ATTEMPTS = 3;
export const PROCESSING_TIMEOUT_MS = 10 * 60 * 1000;
/** First retry delay; BullMQ doubles it on every further attempt. */
export const PROCESSING_BACKOFF_MS = 5_000;

/** HU-016: signed download links live five minutes. */
export const SIGNED_URL_TTL_SECONDS = 300;

/** HU-020: accepted quantity range (decimals allowed, scale <= 6). */
export const MAX_QUANTITY = 100_000;
export const QUANTITY_SCALE = 6;

export const MAX_DESCRIPTION_LENGTH = 500;
export const MAX_BRAND_LENGTH = 120;
export const MAX_CODE_LENGTH = 80;
export const MAX_UNIT_LENGTH = 40;
export const MAX_LIST_NAME_LENGTH = 120;
