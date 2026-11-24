import { readFile, stat } from 'node:fs/promises';
import { basename } from 'node:path';
import { MappedFeed } from '../application/mapped-feed.js';
import type { RawFeed, RawFeedStream } from '../application/ports.js';
import type { ConnectorMapper, RawRecord } from '../domain/mapper.js';
import type {
  FeedItem,
  JsonValue,
  SourceInfo,
  TaxStatus,
} from '../domain/types.js';

const MAX_FILE_BYTES = 100 * 1024 * 1024;
const BATCH = 500;

export class FeedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FeedError';
  }
}

const asRecord = (value: JsonValue): Record<string, JsonValue> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value
    : null;

const text = (value: JsonValue | undefined): string | null => {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
};

/**
 * Maps one object of an import file to a FeedItem. The whole object is kept as
 * `raw`. Non-object entries become items with every field missing, so they are
 * stored as INVALID instead of being dropped.
 *
 * Recognized keys: id, sku, url, title, brand, price, currency,
 * priceIncludesTax (true | false | absent), stock, shipping, gtin,
 * manufacturerCode, inventoryTracked. Any other key (for example
 * `description`) is preserved in `raw` only.
 */
export function mapFileItem(raw: JsonValue): FeedItem {
  const record = asRecord(raw) ?? {};
  const price = record.price;
  const stock = record.stock;
  const tax = record.priceIncludesTax;
  const taxStatus: TaxStatus =
    tax === true ? 'INCLUDED' : tax === false ? 'EXCLUDED' : 'UNKNOWN';
  const tracked = record.inventoryTracked;
  return {
    externalId: text(record.id),
    sku: text(record.sku),
    url: text(record.url),
    title: text(record.title),
    brand: text(record.brand),
    price:
      typeof price === 'string' || typeof price === 'number' ? price : null,
    currency: text(record.currency),
    taxStatus,
    stock:
      typeof stock === 'string' ||
      typeof stock === 'number' ||
      typeof stock === 'boolean'
        ? stock
        : null,
    shipping: text(record.shipping),
    gtin: text(record.gtin),
    manufacturerCode: text(record.manufacturerCode),
    ...(typeof tracked === 'boolean' ? { inventoryTracked: tracked } : {}),
    raw,
  };
}

/** The FILE_IMPORT mapper (HU-037). Bump the version when its mapping changes. */
export const fileImportMapper: ConnectorMapper = {
  kind: 'FILE_IMPORT',
  version: 'file-import@1',
  resources: ['products'],
  map: mapFileItem,
};

/** FILE_IMPORT originals: the objects of an import file, untouched. */
export class FileRawFeed implements RawFeed {
  constructor(private readonly path: string) {}

  async open(source: SourceInfo): Promise<RawFeedStream> {
    if (source.kind !== 'FILE_IMPORT') {
      throw new FeedError(`FileImportFeed cannot read a ${source.kind} source`);
    }
    const info = await stat(this.path).catch(() => null);
    if (!info?.isFile()) throw new FeedError('Import file not found');
    if (info.size > MAX_FILE_BYTES)
      throw new FeedError('Import file is too large');

    let parsed: JsonValue;
    try {
      parsed = JSON.parse(await readFile(this.path, 'utf8')) as JsonValue;
    } catch {
      throw new FeedError('Import file is not valid JSON');
    }
    let items: JsonValue[];
    let complete = true;
    if (Array.isArray(parsed)) {
      items = parsed;
    } else {
      const record = asRecord(parsed);
      if (!record || !Array.isArray(record.items)) {
        throw new FeedError(
          'Import file must be an array or { "items": [...] }',
        );
      }
      items = record.items;
      if (
        record.complete !== undefined &&
        typeof record.complete !== 'boolean'
      ) {
        throw new FeedError('"complete" must be a boolean');
      }
      complete = record.complete !== false;
    }
    const endpoint = `file:${basename(this.path)}`;
    const fetchedAt = new Date();
    return {
      complete,
      async *batches() {
        for (let i = 0; i < items.length; i += BATCH) {
          yield items.slice(i, i + BATCH).map((payload): RawRecord => ({
            payload,
            endpoint,
            apiVersion: null,
            fetchedAt,
          }));
        }
      },
    };
  }
}

/**
 * FILE_IMPORT connector: reads a JSON file that is either an array of items or
 * `{ "complete": boolean, "items": [...] }`. A bare array counts as complete.
 * An unreadable or malformed file throws, which fails the run. The objects are
 * stored as they are (HU-037) and mapped by `fileImportMapper`.
 */
export class FileImportFeed extends MappedFeed {
  constructor(path: string, mapper: ConnectorMapper = fileImportMapper) {
    super(new FileRawFeed(path), mapper);
  }
}
