import type { PublicationFeed } from './ports.js';
import type { SourceInfo, SourceKind, SyncRunScope } from '../domain/types.js';

/** What the executor knows when it asks a connector for a feed. */
export interface ConnectorContext {
  /** 1-based attempt of the job. */
  attempt: number;
  /** FULL (default) or INCREMENTAL: what the run is allowed to read. */
  scope: SyncRunScope;
  /** robots.txt Crawl-delay in ms, when the source declares one. */
  crawlDelayMs: number | null;
  /**
   * Minimum spacing between two requests: 1 s for a public source, or the
   * Crawl-delay when it is larger (HU-030). Zero for private integrations.
   */
  minRequestIntervalMs: number;
}

/**
 * A connector (Shopify 7c, WooCommerce 7d, public 7e) as the executor sees
 * it: it builds the feed of one run. It throws a classified `SyncError` for
 * HTTP and transport failures (see `classifyHttpStatus`).
 */
export interface SyncConnector {
  createFeed(
    source: SourceInfo,
    context: ConnectorContext,
  ): Promise<PublicationFeed> | PublicationFeed;
}

/** The connector of each kind of source that can sync by itself. */
export class ConnectorRegistry {
  private readonly connectors = new Map<SourceKind, SyncConnector>();

  register(kind: SourceKind, connector: SyncConnector): this {
    this.connectors.set(kind, connector);
    return this;
  }

  get(kind: SourceKind): SyncConnector | undefined {
    return this.connectors.get(kind);
  }

  /** Kinds that have a connector (what the scheduler may enqueue). */
  kinds(): SourceKind[] {
    return [...this.connectors.keys()];
  }
}
