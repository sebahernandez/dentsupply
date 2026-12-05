'use client';

import Link from 'next/link';
import { useCallback, type ReactNode } from 'react';
import { NotFoundView } from '@/components/layout/not-found-view';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { Badge } from '@/components/ui/badge';
import { useResource } from '@/hooks/use-resource';
import { isApiError } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import type { ComparisonRun } from '@/lib/api/types';
import { errorMessage } from '@/lib/errors/messages';
import { formatDateTime } from '@/lib/format';

export type RunSection = 'result' | 'selection' | 'drafts';

export interface RunPageData {
  listName: string;
  run: ComparisonRun;
}

/** The list name and the run a comparison screen is about. */
export function useRunPage(listId: string, runId: string) {
  const load = useCallback(
    async (signal: AbortSignal): Promise<RunPageData> => {
      const [detail, run] = await Promise.all([
        api.list(listId, { signal }),
        api.comparisonRun(listId, runId, { signal }),
      ]);
      return { listName: detail.list.name, run: run.run };
    },
    [listId, runId],
  );
  return useResource(load);
}

/** Loads the run and draws the header and tabs shared by its three screens. */
export function RunPage({
  listId,
  runId,
  current,
  children,
}: {
  listId: string;
  runId: string;
  current: RunSection;
  children: (data: RunPageData) => ReactNode;
}) {
  const { resource, reload } = useRunPage(listId, runId);
  if (resource.status === 'loading') return <PageLoading />;
  if (resource.status === 'error') {
    // Someone else's list or run answers the same 404 as a missing one.
    if (isApiError(resource.error) && resource.error.status === 404) {
      return <NotFoundView />;
    }
    return (
      <PageError message={errorMessage(resource.error)} onRetry={reload} />
    );
  }
  const { listName, run } = resource.data;
  return (
    <div className="grid gap-5">
      <nav aria-label="Ruta" className="flex flex-wrap gap-x-4 gap-y-1">
        <Link
          href={`/lists/${listId}/versions/${run.versionNumber}`}
          className="text-sm underline underline-offset-4"
        >
          ← Versión {run.versionNumber} de la lista
        </Link>
        <Link
          href={`/lists/${listId}/comparisons`}
          className="text-sm underline underline-offset-4"
        >
          Historial de comparaciones
        </Link>
      </nav>
      <header className="grid gap-2">
        <h1 className="font-heading text-2xl font-semibold break-words">
          Comparación de «{listName}»
        </h1>
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <Badge variant="secondary">Versión {run.versionNumber}</Badge>
          <span>Comparada el {formatDateTime(run.comparedAt)}</span>
        </div>
        <p className="text-sm text-muted-foreground">
          Esta comparación es una copia fija de las ofertas guardadas en la
          versión: no cambia aunque cambien los precios o el catálogo. Para
          comparar con datos nuevos, actualiza los resultados de la versión y
          compara de nuevo.
        </p>
      </header>
      <RunTabs listId={listId} runId={runId} current={current} />
      {children(resource.data)}
    </div>
  );
}

const TABS: { key: RunSection; label: string; path: string }[] = [
  { key: 'result', label: 'Resultado', path: '' },
  { key: 'selection', label: 'Selección', path: '/selection' },
  { key: 'drafts', label: 'Solicitudes de cotización', path: '/drafts' },
];

function RunTabs({
  listId,
  runId,
  current,
}: {
  listId: string;
  runId: string;
  current: RunSection;
}) {
  return (
    <nav aria-label="Secciones de la comparación" data-testid="run-tabs">
      <ul className="flex flex-wrap gap-2">
        {TABS.map((tab) => (
          <li key={tab.key}>
            <Link
              href={`/lists/${listId}/comparisons/${runId}${tab.path}`}
              aria-current={tab.key === current ? 'page' : undefined}
              className={`inline-flex rounded-lg border px-2.5 py-1 text-sm ${
                tab.key === current ? 'bg-muted font-medium' : 'hover:bg-muted'
              }`}
            >
              {tab.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
