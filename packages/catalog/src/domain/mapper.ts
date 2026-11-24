import type {
  FeedItem,
  ItemProvenance,
  JsonValue,
  SourceKind,
} from './types.js';

/**
 * One original item exactly as a connector received it (HU-037): the GraphQL
 * product of Shopify, the JSON of WooCommerce, a schema.org block, a row of an
 * import file. It is what gets stored, untouched, before anything is derived.
 */
export interface RawRecord {
  /** The payload as it arrived. Never modified by the pipeline. */
  payload: JsonValue;
  /** Endpoint or URL queried (no credentials, no secret query parameters). */
  endpoint: string | null;
  /** API version when the source has one (for example a Shopify version). */
  apiVersion: string | null;
  fetchedAt: Date;
}

/** The only resources a connector may ask a store for (HU-037). */
export type ConnectorResource = 'products' | 'inventory';
export const ALLOWED_CONNECTOR_RESOURCES: readonly ConnectorResource[] = [
  'products',
  'inventory',
];

/**
 * Versioned mapper of one kind of source: raw payload -> FeedItem. A fix of a
 * mapper bumps its `version`, and a remap re-derives the publications from the
 * stored originals with the new one.
 */
export interface ConnectorMapper {
  kind: SourceKind;
  /** For example `file-import@1`; recorded with every stored original. */
  version: string;
  /**
   * What the connector asks the store for. Customers and orders are never
   * requested, so they can never be stored (HU-037).
   */
  resources: readonly ConnectorResource[];
  /** Pure: no I/O. Throws when the payload cannot be mapped. */
  map(payload: JsonValue): FeedItem;
}

export class MapperRegistryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MapperRegistryError';
  }
}

/** The current mapper of each kind of source. */
export class MapperRegistry {
  private readonly mappers = new Map<SourceKind, ConnectorMapper>();

  /** Registers (or replaces with a new version) the mapper of a kind. */
  register(mapper: ConnectorMapper): this {
    const extra = (mapper.resources as readonly string[]).filter(
      (resource) =>
        !(ALLOWED_CONNECTOR_RESOURCES as readonly string[]).includes(resource),
    );
    if (extra.length > 0) {
      throw new MapperRegistryError(
        `A connector may only read ${ALLOWED_CONNECTOR_RESOURCES.join(' and ')}, not ${extra.join(', ')}`,
      );
    }
    if (!/^[a-z0-9-]+@\d+(\.\d+)*$/.test(mapper.version)) {
      throw new MapperRegistryError(
        `Invalid mapper version "${mapper.version}" (expected name@1)`,
      );
    }
    this.mappers.set(mapper.kind, mapper);
    return this;
  }

  get(kind: SourceKind): ConnectorMapper | undefined {
    return this.mappers.get(kind);
  }

  require(kind: SourceKind): ConnectorMapper {
    const mapper = this.mappers.get(kind);
    if (!mapper) throw new MapperRegistryError(`No mapper for ${kind}`);
    return mapper;
  }
}

/** Code recorded for an item whose original could not be mapped. */
export const MAPPING_FAILED = 'MAPPING_FAILED';

const EMPTY_ITEM = (raw: JsonValue): FeedItem => ({
  externalId: null,
  sku: null,
  url: null,
  title: null,
  brand: null,
  price: null,
  currency: null,
  taxStatus: 'UNKNOWN',
  stock: null,
  shipping: null,
  raw,
});

export interface MappedRecord {
  item: FeedItem;
  /** Set when the mapper failed: the original is kept, flagged invalid. */
  errorCode: string | null;
}

/**
 * Maps one original. The payload is stored as `raw` exactly as it arrived,
 * whatever the mapper does (it cannot alter or lose it), together with its
 * provenance. When the mapper throws, the item keeps the original with every
 * derived field empty: it is stored INVALID, the error is counted, and a later
 * remap with a fixed mapper recovers it.
 */
export function mapRecord(
  mapper: ConnectorMapper,
  record: RawRecord,
): MappedRecord {
  const provenance: ItemProvenance = {
    endpoint: record.endpoint,
    apiVersion: record.apiVersion,
    fetchedAt: record.fetchedAt,
    mapperVersion: mapper.version,
  };
  try {
    const mapped = mapper.map(record.payload);
    return {
      item: { ...mapped, raw: record.payload, provenance },
      errorCode: null,
    };
  } catch {
    return {
      item: { ...EMPTY_ITEM(record.payload), provenance },
      errorCode: MAPPING_FAILED,
    };
  }
}
