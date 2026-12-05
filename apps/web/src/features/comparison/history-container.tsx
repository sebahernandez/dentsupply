'use client';

import Link from 'next/link';
import { useCallback, useState } from 'react';
import { NotFoundView } from '@/components/layout/not-found-view';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { useResource } from '@/hooks/use-resource';
import { ErrorAlert } from '@/features/lists/error-alert';
import { toActionError, type ActionError } from '@/features/lists/errors';
import { isApiError } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import type { ComparisonHistoryEntry } from '@/lib/api/types';
import { errorMessage } from '@/lib/errors/messages';
import { HistoryView } from './history-view';

/** The comparison history of one list, newest first (HU-050). */
export function HistoryContainer({ listId }: { listId: string }) {
  const load = useCallback(
    (signal: AbortSignal) =>
      Promise.all([
        api.list(listId, { signal }),
        api.comparisonHistory(listId, { signal }),
      ]),
    [listId],
  );
  const { resource, reload } = useResource(load);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<ActionError | null>(null);
  const [removed, setRemoved] = useState<string[]>([]);

  async function remove(entry: ComparisonHistoryEntry) {
    setDeletingId(entry.id);
    setError(null);
    try {
      await api.deleteComparisonRun(listId, entry.id);
      setRemoved((ids) => [...ids, entry.id]);
      reload();
    } catch (failure) {
      if (isApiError(failure) && failure.status === 404) {
        // Already gone (another tab): the list is simply refreshed.
        setRemoved((ids) => [...ids, entry.id]);
        reload();
      } else {
        setError(toActionError(failure));
      }
    } finally {
      setDeletingId(null);
    }
  }

  if (resource.status === 'loading') return <PageLoading />;
  if (resource.status === 'error') {
    if (isApiError(resource.error) && resource.error.status === 404) {
      return <NotFoundView />;
    }
    return (
      <PageError message={errorMessage(resource.error)} onRetry={reload} />
    );
  }
  const [detail, history] = resource.data;
  const entries = history.comparisons.filter((e) => !removed.includes(e.id));
  return (
    <div className="grid gap-5">
      <nav aria-label="Ruta">
        <Link
          href={
            detail.list.latestVersion
              ? `/lists/${listId}/versions/${detail.list.latestVersion}`
              : `/lists/${listId}`
          }
          className="text-sm underline underline-offset-4"
        >
          ← {detail.list.name}
        </Link>
      </nav>
      <header className="grid gap-2">
        <h1 className="font-heading text-2xl font-semibold break-words">
          Comparaciones de «{detail.list.name}»
        </h1>
        <p className="text-sm text-muted-foreground">
          De la más nueva a la más antigua. Cada comparación es una copia fija:
          no cambia aunque cambien los precios. Solo tú las ves.
        </p>
      </header>
      {error ? <ErrorAlert error={error} /> : null}
      <HistoryView
        listId={listId}
        entries={entries}
        deletingId={deletingId}
        onDelete={remove}
      />
    </div>
  );
}
