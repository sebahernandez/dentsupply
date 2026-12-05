'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ConfirmButton } from '@/components/form/confirm-button';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button, buttonVariants } from '@/components/ui/button';
import { isApiError } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import type {
  ComparisonRun,
  ComparisonSelection,
  ComparisonStrategy,
} from '@/lib/api/types';
import { errorMessage } from '@/lib/errors/messages';
import { ErrorAlert } from '@/features/lists/error-alert';
import { toActionError, type ActionError } from '@/features/lists/errors';
import { formatDateTime } from '@/lib/format';
import { PlanTotals } from './plan-summary';
import { RunPage } from './run-page';
import { SelectionLines } from './selection-lines';
import { STRATEGY_LABELS } from './labels';

type Loaded =
  | { state: 'loading' }
  | { state: 'none' }
  | { state: 'ready'; selection: ComparisonSelection }
  | { state: 'error'; error: unknown };

/**
 * The editable selection of a run (HU-047). Every change is saved by itself
 * and the totals come back recalculated; a change made from another tab is
 * reported instead of overwritten. The run itself never changes.
 */
export function SelectionContainer({
  listId,
  runId,
}: {
  listId: string;
  runId: string;
}) {
  return (
    <RunPage listId={listId} runId={runId} current="selection">
      {({ run }) => <SelectionScreen listId={listId} run={run} />}
    </RunPage>
  );
}

function SelectionScreen({
  listId,
  run,
}: {
  listId: string;
  run: ComparisonRun;
}) {
  const [loaded, setLoaded] = useState<Loaded>({ state: 'loading' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ActionError | null>(null);
  const [conflict, setConflict] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  // The latest version, so edits made one after another never use a stale one.
  const versionRef = useRef(0);

  const load = useCallback(
    (signal?: AbortSignal) =>
      api.comparisonSelection(listId, run.id, { signal }).then(
        ({ selection }) => {
          versionRef.current = selection.version;
          setLoaded({ state: 'ready', selection });
        },
        (failure: unknown) => {
          if (signal?.aborted) return;
          if (isApiError(failure) && failure.status === 404) {
            setLoaded({ state: 'none' });
          } else {
            setLoaded({ state: 'error', error: failure });
          }
        },
      ),
    [listId, run.id],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function change(
    action: (version: number) => Promise<{ selection: ComparisonSelection }>,
  ) {
    setBusy(true);
    setError(null);
    setConflict(false);
    try {
      const { selection } = await action(versionRef.current);
      versionRef.current = selection.version;
      setLoaded({ state: 'ready', selection });
      setSavedAt(selection.updatedAt);
    } catch (failure) {
      if (isApiError(failure) && failure.code === 'SELECTION_CHANGED') {
        // The API sends the current selection: show it, keep the other tab's.
        const current = failure.extra.current as
          ComparisonSelection | undefined;
        if (current) {
          versionRef.current = current.version;
          setLoaded({ state: 'ready', selection: current });
        } else {
          await load();
        }
        setConflict(true);
      } else {
        setError(toActionError(failure));
      }
    } finally {
      setBusy(false);
    }
  }

  async function start(strategy: ComparisonStrategy) {
    setBusy(true);
    setError(null);
    try {
      const { selection } = await api.startSelection(listId, run.id, strategy);
      versionRef.current = selection.version;
      setLoaded({ state: 'ready', selection });
    } catch (failure) {
      if (isApiError(failure) && failure.code === 'SELECTION_EXISTS') {
        await load();
      } else {
        setError(toActionError(failure));
      }
    } finally {
      setBusy(false);
    }
  }

  if (loaded.state === 'loading') return <PageLoading />;
  if (loaded.state === 'error') {
    return (
      <PageError
        message={errorMessage(loaded.error)}
        onRetry={() => void load()}
      />
    );
  }
  if (loaded.state === 'none') {
    return (
      <section
        className="grid gap-3 rounded-xl border p-4"
        data-testid="no-selection"
      >
        <h2 className="font-heading text-lg">Todavía no hay una selección</h2>
        <p className="text-sm text-muted-foreground">
          La selección es tu copia editable de esta comparación: parte de una
          estrategia y te deja cambiar la oferta de cada ítem. Elige desde cuál
          quieres partir.
        </p>
        {error ? <ErrorAlert error={error} /> : null}
        <div className="flex flex-wrap gap-2">
          {(['MIN_COST', 'MIN_SUPPLIERS'] as const).map((strategy) => (
            <Button
              key={strategy}
              variant="outline"
              disabled={busy}
              onClick={() => void start(strategy)}
            >
              Partir desde «{STRATEGY_LABELS[strategy]}»
            </Button>
          ))}
        </div>
      </section>
    );
  }

  const { selection } = loaded;
  return (
    <div className="grid gap-4">
      <section className="grid gap-3 rounded-xl border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-heading text-lg">Totales de la selección</h2>
          <p
            className="text-xs text-muted-foreground"
            data-testid="start-strategy"
          >
            Punto de partida: {STRATEGY_LABELS[selection.startStrategy]}
          </p>
        </div>
        <PlanTotals totals={selection} live />
        <p
          role="status"
          aria-live="polite"
          className="min-h-4 text-xs text-muted-foreground"
          data-testid="save-status"
        >
          {busy
            ? 'Guardando…'
            : savedAt
              ? `Cambios guardados (${formatDateTime(savedAt)}).`
              : 'Cada cambio se guarda solo.'}
        </p>
        <div className="flex flex-wrap gap-2">
          <ConfirmButton
            label="Reiniciar la selección"
            title="¿Reiniciar la selección?"
            description={`Todos los ítems vuelven a la oferta de «${STRATEGY_LABELS[selection.startStrategy]}» y se pierden tus ajustes manuales. Los borradores de solicitud de cotización quedarán marcados como «la selección cambió».`}
            confirmLabel="Reiniciar"
            variant="outline"
            disabled={busy}
            onConfirm={() =>
              change((version) => api.resetSelection(listId, run.id, version))
            }
          />
          <Link
            href={`/lists/${listId}/comparisons/${run.id}/drafts`}
            className={buttonVariants({ variant: 'default', size: 'sm' })}
          >
            Preparar solicitudes de cotización
          </Link>
        </div>
      </section>
      {conflict ? (
        <Alert variant="destructive" role="alert" data-testid="conflict">
          <AlertDescription>
            La selección cambió desde que la abriste (por ejemplo, en otra
            pestaña). Mostramos la versión actual; tu último cambio no se
            guardó. Revísala y vuelve a hacerlo si todavía lo quieres.
          </AlertDescription>
        </Alert>
      ) : null}
      {error ? <ErrorAlert error={error} /> : null}
      <SelectionLines
        items={run.items}
        lines={selection.lines}
        busy={busy}
        onSet={(itemId, publicationId) =>
          void change((version) =>
            api.setSelectionItem(
              listId,
              run.id,
              itemId,
              publicationId,
              version,
            ),
          )
        }
        onRevert={(itemId) =>
          void change((version) =>
            api.revertSelectionItem(listId, run.id, itemId, version),
          )
        }
      />
    </div>
  );
}
