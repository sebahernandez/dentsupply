import {
  HttpException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectPinoLogger, PinoLogger } from 'nestjs-pino';
import { AppearanceRecorder } from '@dentsupply/catalog';
import {
  AnonymousQuotaService,
  type QuotaView,
} from './anonymous-quota.service.js';
import { SearchEngine } from './search-engine.js';
import {
  PendingSearchService,
  type ClaimedPending,
} from './pending-search.service.js';
import { QuotaExhaustedException, SearchFailedError } from './search-errors.js';
import {
  SearchHistoryService,
  type HistoryEntryView,
} from './search-history.service.js';
import type { SearchPageView } from './search-types.js';
import {
  normalizeQuery,
  queryFingerprint,
  type SearchFilters,
} from '../domain/query.js';
import {
  ANONYMOUS_QUOTA,
  SEARCH_CONFIG,
  type SearchConfig,
} from '../search.config.js';

export interface AnonymousCaller {
  visitorId: string;
  /** HMAC of the client network (never the IP). */
  ipHash: string;
}

export interface SearchOutcome {
  view: SearchPageView;
  /** Remaining anonymous quota; null for authenticated users. */
  quota: QuotaView | null;
  /** The history entry created by this execution (page 1, authenticated). */
  historyEntryId: string | null;
}

type Outcome = 'results' | 'no_results' | 'blocked' | 'error';

/**
 * The search use cases: anonymous (quota), authenticated (history), re-run
 * from history and execution of a pending query.
 *
 * Logging (HU-006): one line per search with outcome, result count and
 * duration. The request id is bound by the request logger. The query text is
 * never logged, and unexpected errors are reduced to SearchFailedError so no
 * message that might quote it escapes.
 */
@Injectable()
export class SearchService {
  constructor(
    @Inject(SearchEngine) private readonly engine: SearchEngine,
    @Inject(AnonymousQuotaService)
    private readonly quota: AnonymousQuotaService,
    @Inject(SearchHistoryService)
    private readonly history: SearchHistoryService,
    @Inject(PendingSearchService)
    private readonly pending: PendingSearchService,
    @Inject(AppearanceRecorder) private readonly analytics: AppearanceRecorder,
    @Inject(SEARCH_CONFIG) private readonly config: SearchConfig,
    @InjectPinoLogger(SearchService.name) private readonly logger: PinoLogger,
  ) {}

  /** Anonymous search: only a valid search (>= 1 result, no error) consumes. */
  async searchAnonymous(
    caller: AnonymousCaller,
    text: string,
    filters: SearchFilters | undefined,
    page: number,
  ): Promise<SearchOutcome> {
    return this.observed(async () => {
      const query = normalizeQuery(text, filters);
      const fingerprint = queryFingerprint(
        this.config.visitorCookieSecret,
        query,
      );
      const before = await this.quota.peek(
        caller.visitorId,
        caller.ipHash,
        fingerprint,
      );
      if (before.blocked) await this.block(caller, text, filters);

      const view = await this.engine.run(text, filters, page);
      let remaining = before.remaining;
      if (view.total > 0 && !before.repeated) {
        const consumed = await this.quota.consume(
          caller.visitorId,
          caller.ipHash,
          fingerprint,
        );
        // Someone else spent the last search while this one was running.
        if (consumed.outcome === 'blocked')
          await this.block(caller, text, filters);
        remaining = consumed.remaining;
      }
      // HU-055: the anonymous identifier of the quota is the actor. Counted
      // only once the search is really delivered (not refused by the quota).
      this.countAppearances(caller.visitorId, view);
      return {
        view,
        quota: { limit: ANONYMOUS_QUOTA, remaining },
        historyEntryId: null,
      };
    });
  }

  /** Authenticated search: no quota; page 1 is saved in the private history. */
  async searchAuthenticated(
    userId: string,
    text: string,
    filters: SearchFilters | undefined,
    page: number,
  ): Promise<SearchOutcome> {
    return this.observed(async () => {
      const view = await this.engine.run(text, filters, page);
      this.countAppearances(userId, view);
      const entry =
        page === 1
          ? await this.history.record(userId, text.trim(), filters, view.total)
          : null;
      return { view, quota: null, historyEntryId: entry?.id ?? null };
    });
  }

  /** Search for a SUPPLIER account: no quota and nothing is stored. */
  async searchWithoutHistory(
    text: string,
    filters: SearchFilters | undefined,
    page: number,
  ): Promise<SearchPageView> {
    const outcome = await this.observed(async () => ({
      view: await this.engine.run(text, filters, page),
      quota: null,
      historyEntryId: null,
    }));
    return outcome.view;
  }

  /**
   * HU-055: every publication this interactive search returned is one
   * appearance. Fire-and-forget: it never throws and is never awaited, so
   * counting cannot break or slow the search. SUPPLIER searches
   * (`searchWithoutHistory`) and list or comparison searches never come here.
   */
  private countAppearances(actorId: string, view: SearchPageView): void {
    const offers = [
      ...view.results.flatMap((result) => result.offers),
      ...view.alternatives.items.flatMap((item) => item.offers),
    ];
    this.analytics.recordSafely(
      actorId,
      offers.map((offer) => ({
        publicationId: offer.publicationId,
        supplierId: offer.supplierId,
      })),
    );
  }

  /** Re-runs a history entry against the current catalog (a new entry). */
  async rerun(userId: string, entryId: string): Promise<SearchOutcome> {
    const entry = await this.guard(() => this.history.find(userId, entryId));
    if (!entry) throw new NotFoundException();
    return this.searchAuthenticated(userId, entry.queryText, entry.filters, 1);
  }

  /** Executes the pending query once; if it fails it stays pending. */
  async acceptPending(
    userId: string,
    visitorId: string,
  ): Promise<SearchOutcome | null> {
    const claimed = await this.guard(() => this.pending.claim(visitorId));
    if (!claimed) return null;
    try {
      return await this.searchAuthenticated(
        userId,
        claimed.queryText,
        claimed.filters,
        1,
      );
    } catch (error) {
      await this.restore(claimed);
      throw error;
    }
  }

  offerPending(visitorId: string) {
    return this.guard(() => this.pending.offer(visitorId));
  }

  dismissPending(visitorId: string) {
    return this.guard(() => this.pending.dismiss(visitorId));
  }

  async quotaFor(caller: AnonymousCaller): Promise<QuotaView> {
    const peek = await this.guard(() =>
      this.quota.peek(caller.visitorId, caller.ipHash, null),
    );
    return { limit: ANONYMOUS_QUOTA, remaining: peek.remaining };
  }

  listHistory(userId: string, page: number) {
    return this.guard(() => this.history.list(userId, page));
  }

  async deleteHistoryEntry(userId: string, entryId: string): Promise<void> {
    const removed = await this.guard(() =>
      this.history.remove(userId, entryId),
    );
    if (!removed) throw new NotFoundException();
  }

  deleteAllHistory(userId: string) {
    return this.guard(() => this.history.removeAll(userId));
  }

  private async restore(claimed: ClaimedPending): Promise<void> {
    try {
      await this.pending.restore(claimed);
    } catch {
      this.logger.error({ event: 'search.pending_restore_failed' });
    }
  }

  /** Saves the query as pending (best effort) and refuses the search. */
  private async block(
    caller: AnonymousCaller,
    text: string,
    filters: SearchFilters | undefined,
  ): Promise<never> {
    let pendingSaved = true;
    try {
      await this.quota.savePending(
        caller.visitorId,
        text.trim(),
        filters ?? {},
      );
    } catch {
      pendingSaved = false;
    }
    throw new QuotaExhaustedException(
      { limit: ANONYMOUS_QUOTA, remaining: 0 },
      pendingSaved,
    );
  }

  /** Runs a data-access step; whatever fails becomes a detail-free error. */
  private async guard<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof HttpException) throw error;
      this.logger.error({
        event: 'search.error',
        errorName: error instanceof Error ? error.name : 'unknown',
      });
      throw new SearchFailedError();
    }
  }

  private async observed(
    work: () => Promise<SearchOutcome>,
  ): Promise<SearchOutcome> {
    const started = performance.now();
    let outcome: Outcome = 'error';
    let resultCount = 0;
    try {
      const result = await this.guard(work);
      resultCount = result.view.total;
      outcome = resultCount > 0 ? 'results' : 'no_results';
      return result;
    } catch (error) {
      if (error instanceof QuotaExhaustedException) outcome = 'blocked';
      throw error;
    } finally {
      this.logger.info({
        event: 'search',
        outcome,
        resultCount,
        durationMs: Math.round(performance.now() - started),
      });
    }
  }
}

export type { HistoryEntryView };
