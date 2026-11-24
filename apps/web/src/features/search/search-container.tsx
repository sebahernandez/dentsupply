'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { useSession } from '@/features/session/session-provider';
import { api } from '@/lib/api/endpoints';
import { isApiError } from '@/lib/api/client';
import type { SearchResponse } from '@/lib/api/types';
import { describeError, errorMessage } from '@/lib/errors/messages';
import { ResultsView } from './results-view';
import { cacheSearch, cachedSearch } from './search-cache';
import { SearchForm } from './search-form';
import {
  buildSearchHref,
  parseSearchParams,
  searchKey,
  toApiFilters,
  validateQuery,
  type SearchInput,
} from './search-params';
import {
  QuotaExhaustedView,
  QuotaIndicator,
  SearchErrorView,
} from './search-states';
import { useAnonymousQuota } from './use-anonymous-quota';

type Outcome =
  | { status: 'ready'; response: SearchResponse }
  | { status: 'error'; error: unknown };

/** The request id of an API failure, the reference code for support. */
export function requestIdOf(error: unknown): string | null {
  if (!isApiError(error)) return null;
  const { requestId } = error.extra;
  return typeof requestId === 'string' && requestId ? requestId : null;
}

/**
 * The results route (HU-003): the query, filters and page live in the URL, so
 * a search can be bookmarked and back/forward work. The page asks the API and
 * hands the answer to the presentational views; an error is never drawn as an
 * empty result.
 */
export function SearchContainer() {
  const router = useRouter();
  const params = useSearchParams();
  const { session } = useSession();
  const { quota, update: updateQuota } = useAnonymousQuota();
  const input = useMemo(() => parseSearchParams(params), [params]);
  const key = searchKey(input);
  const queryProblem = input.query ? validateQuery(input.query) : null;
  const runnable = input.query !== '' && queryProblem === null;

  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    token: string;
    outcome: Outcome;
  } | null>(null);
  const token = `${key}#${attempt}`;

  useEffect(() => {
    if (!runnable) return;
    const controller = new AbortController();
    const { signal } = controller;
    const forced = attempt > 0;
    const run = async (): Promise<SearchResponse> => {
      const cached = forced ? null : cachedSearch(key);
      if (cached) return cached;
      const response = await api.search(
        {
          query: input.query,
          filters: toApiFilters(input),
          page: input.page,
        },
        { signal },
      );
      cacheSearch(key, response);
      return response;
    };
    run().then(
      (response) => {
        if (signal.aborted) return;
        updateQuota(response.quota);
        setResult({ token, outcome: { status: 'ready', response } });
      },
      (error: unknown) => {
        if (signal.aborted) return;
        if (isApiError(error) && error.code === 'QUOTA_EXHAUSTED') {
          const exhausted = error.extra.quota as
            { limit: number; remaining: number } | undefined;
          updateQuota(exhausted ?? null);
        }
        setResult({ token, outcome: { status: 'error', error } });
      },
    );
    return () => controller.abort();
    // `input` is fully described by `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, attempt, runnable]);

  const go = useCallback(
    (next: SearchInput) => router.push(buildSearchHref(next)),
    [router],
  );
  const retry = useCallback(() => setAttempt((value) => value + 1), []);

  const outcome = result?.token === token ? result.outcome : null;
  const canReport =
    session.status === 'authenticated' &&
    session.user.profileComplete &&
    // Only professionals can report a match (the API refuses suppliers).
    session.user.accountType === 'PROFESSIONAL';
  const validationError =
    outcome?.status === 'error' &&
    isApiError(outcome.error) &&
    outcome.error.code === 'VALIDATION_FAILED'
      ? describeError(outcome.error).fields.query
      : undefined;

  return (
    <div className="grid gap-5">
      <h1 className="font-heading text-2xl font-semibold">Buscar insumos</h1>
      <div className="grid gap-1">
        <SearchForm
          key={input.query}
          initialQuery={input.query}
          apiError={queryProblem ?? validationError}
          onSubmit={(query) => go({ query, attributes: {}, page: 1 })}
        />
        <QuotaIndicator quota={quota} />
      </div>
      {runnable ? (
        <Body
          input={input}
          outcome={outcome}
          canReport={canReport}
          onRetry={retry}
          onFiltersChange={(filters) => go({ ...input, ...filters, page: 1 })}
        />
      ) : null}
      {session.status === 'authenticated' &&
      session.user.accountType === 'PROFESSIONAL' ? (
        <p className="text-sm text-muted-foreground">
          Tus búsquedas quedan guardadas en tu{' '}
          <Link href="/history" className="underline underline-offset-4">
            historial
          </Link>
          .
        </p>
      ) : null}
    </div>
  );
}

function Body({
  input,
  outcome,
  canReport,
  onRetry,
  onFiltersChange,
}: {
  input: SearchInput;
  outcome: Outcome | null;
  canReport: boolean;
  onRetry: () => void;
  onFiltersChange: (next: Pick<SearchInput, 'brand' | 'attributes'>) => void;
}) {
  if (!outcome) return <PageLoading label="Buscando…" />;
  if (outcome.status === 'ready') {
    return (
      <ResultsView
        response={outcome.response}
        input={input}
        canReport={canReport}
        onFiltersChange={onFiltersChange}
      />
    );
  }
  const { error } = outcome;
  if (isApiError(error) && error.code === 'QUOTA_EXHAUSTED') {
    return (
      <QuotaExhaustedView
        query={input.query}
        pendingSaved={error.extra.pendingSaved === true}
      />
    );
  }
  // The API's own validation message is already shown under the search box.
  if (isApiError(error) && error.code === 'VALIDATION_FAILED') return null;
  return (
    <SearchErrorView
      message={errorMessage(error)}
      requestId={requestIdOf(error)}
      onRetry={onRetry}
    >
      {isApiError(error) && error.code === 'PROFILE_INCOMPLETE' ? (
        <Link href="/complete-profile" className="underline">
          Completar mi especialidad
        </Link>
      ) : null}
    </SearchErrorView>
  );
}
