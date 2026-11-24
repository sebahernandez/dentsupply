'use client';

import { useCallback, useEffect, useState } from 'react';
import { NotFoundView } from '@/components/layout/not-found-view';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { api } from '@/lib/api/endpoints';
import { isApiError } from '@/lib/api/client';
import type { QueueItem } from '@/lib/api/types';
import { errorMessage } from '@/lib/errors/messages';
import { QueueList } from './queue-view';
import { ReviewGate } from './review-gate';

export const QUEUE_PAGE_SIZE = 10;

type QueueState =
  | { status: 'loading' }
  | { status: 'error'; error: unknown }
  | {
      status: 'ready';
      items: QueueItem[];
      nextCursor: string | null;
      loadingMore: boolean;
      moreError?: string;
    };

export function QueueContainer() {
  return (
    <ReviewGate>
      <Queue />
    </ReviewGate>
  );
}

function Queue() {
  const [state, setState] = useState<QueueState>({ status: 'loading' });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api
      .reviewQueue({ limit: QUEUE_PAGE_SIZE }, { signal: controller.signal })
      .then(
        (page) => {
          if (controller.signal.aborted) return;
          setState({
            status: 'ready',
            items: page.items,
            nextCursor: page.nextCursor,
            loadingMore: false,
          });
        },
        (error: unknown) => {
          if (!controller.signal.aborted) setState({ status: 'error', error });
        },
      );
    return () => controller.abort();
  }, [version]);

  const loadMore = useCallback(async () => {
    if (state.status !== 'ready' || !state.nextCursor || state.loadingMore) {
      return;
    }
    const { items, nextCursor } = state;
    setState({ ...state, loadingMore: true, moreError: undefined });
    try {
      const page = await api.reviewQueue({
        limit: QUEUE_PAGE_SIZE,
        cursor: nextCursor,
      });
      setState({
        status: 'ready',
        items: [...items, ...page.items],
        nextCursor: page.nextCursor,
        loadingMore: false,
      });
    } catch (error) {
      setState({
        status: 'ready',
        items,
        nextCursor,
        loadingMore: false,
        moreError: errorMessage(error),
      });
    }
  }, [state]);

  return (
    <div className="grid gap-6">
      <div className="grid gap-1">
        <h1 className="font-heading text-2xl font-semibold">
          Revisión de catálogo
        </h1>
        <p className="text-sm text-muted-foreground">
          Publicaciones señaladas para revisión, con el motivo de cada una. Tus
          correcciones quedan auditadas y nunca modifican el contenido original.
        </p>
      </div>
      {state.status === 'loading' ? <PageLoading /> : null}
      {state.status === 'error' ? (
        isApiError(state.error) && state.error.status === 404 ? (
          <NotFoundView />
        ) : (
          <PageError
            message={errorMessage(state.error)}
            onRetry={() => setVersion((value) => value + 1)}
          />
        )
      ) : null}
      {state.status === 'ready' ? (
        <>
          <QueueList
            items={state.items}
            hasMore={state.nextCursor !== null}
            loadingMore={state.loadingMore}
            onLoadMore={loadMore}
          />
          <div role="status" aria-live="polite">
            {state.moreError ? (
              <p className="text-sm text-destructive">{state.moreError}</p>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
