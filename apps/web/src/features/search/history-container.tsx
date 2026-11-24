'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useState } from 'react';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { Button } from '@/components/ui/button';
import { useResource } from '@/hooks/use-resource';
import { api } from '@/lib/api/endpoints';
import type { HistoryEntry } from '@/lib/api/types';
import { errorMessage } from '@/lib/errors/messages';
import { HistoryList } from './history-view';
import { cacheSearch } from './search-cache';
import { buildSearchHref, inputFromSaved, searchKey } from './search-params';

/** Search history page: repeat, delete one, delete all (owner only). */
export function HistoryContainer() {
  const router = useRouter();
  const [page, setPage] = useState(1);
  const load = useCallback(
    (signal: AbortSignal) => api.searchHistory(page, { signal }),
    [page],
  );
  const { resource, reload } = useResource(load);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState<string>();

  async function rerun(entry: HistoryEntry) {
    setBusyId(entry.id);
    setActionError(undefined);
    try {
      // Runs against today's catalog and is saved as a new entry; the results
      // page shows this same answer instead of searching a second time.
      const response = await api.rerunSearch(entry.id);
      const input = inputFromSaved(entry.queryText, entry.filters);
      cacheSearch(searchKey(input), response);
      router.push(buildSearchHref(input));
    } catch (error) {
      setActionError(errorMessage(error));
      setBusyId(null);
    }
  }

  async function remove(entry: HistoryEntry) {
    setBusyId(entry.id);
    setActionError(undefined);
    try {
      await api.deleteHistoryEntry(entry.id);
      reload();
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setBusyId(null);
    }
  }

  async function removeAll() {
    setDeleting(true);
    setActionError(undefined);
    try {
      await api.deleteHistory();
      setPage(1);
      reload();
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="grid gap-5">
      <h1 className="font-heading text-2xl font-semibold">
        Historial de búsquedas
      </h1>
      <p className="text-sm text-muted-foreground">
        Solo tú ves estas búsquedas. Guardamos el texto, los filtros, la fecha y
        la cantidad de resultados, no los resultados: al repetir una búsqueda se
        usa el catálogo actual.
      </p>
      {actionError ? <PageError message={actionError} /> : null}
      {resource.status === 'loading' ? <PageLoading /> : null}
      {resource.status === 'error' ? (
        <PageError message={errorMessage(resource.error)} onRetry={reload} />
      ) : null}
      {resource.status === 'ready' ? (
        <>
          <HistoryList
            entries={resource.data.entries}
            busyId={busyId}
            deleting={deleting}
            onRerun={rerun}
            onDelete={remove}
            onDeleteAll={removeAll}
          />
          {resource.data.total > resource.data.pageSize ? (
            <nav
              aria-label="Paginación del historial"
              className="flex items-center justify-between gap-3"
            >
              <Button
                variant="outline"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage((value) => value - 1)}
              >
                Anterior
              </Button>
              <span className="text-sm text-muted-foreground">
                Página {resource.data.page} de{' '}
                {Math.ceil(resource.data.total / resource.data.pageSize)}
              </span>
              <Button
                variant="outline"
                size="sm"
                disabled={page * resource.data.pageSize >= resource.data.total}
                onClick={() => setPage((value) => value + 1)}
              >
                Siguiente
              </Button>
            </nav>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
