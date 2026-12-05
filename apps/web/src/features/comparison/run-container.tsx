'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { isApiError } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import type { ComparisonRun, ComparisonStrategy } from '@/lib/api/types';
import { ErrorAlert } from '@/features/lists/error-alert';
import { toActionError, type ActionError } from '@/features/lists/errors';
import { STRATEGY_LABELS, describeRunWarning } from './labels';
import { RunItems } from './run-items';
import { RunPage } from './run-page';
import { StrategyCard } from './strategy-card';

export function RunWarnings({ run }: { run: ComparisonRun }) {
  if (run.warnings.length === 0) return null;
  return (
    <Alert data-testid="run-warnings">
      <AlertDescription>
        <ul className="grid gap-1.5" aria-label="Avisos de la comparación">
          {run.warnings.map((warning) => (
            <li key={warning.code} data-warning={warning.code}>
              {describeRunWarning(warning)}
            </li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}

/**
 * The result of one comparison run (HU-043..HU-045): both strategies side by
 * side, and the detail of every item. From here the owner starts the
 * editable selection (HU-047) from one of the strategies.
 */
export function RunContainer({
  listId,
  runId,
}: {
  listId: string;
  runId: string;
}) {
  return (
    <RunPage listId={listId} runId={runId} current="result">
      {({ run }) => <RunResult listId={listId} run={run} />}
    </RunPage>
  );
}

function RunResult({ listId, run }: { listId: string; run: ComparisonRun }) {
  const router = useRouter();
  const [starting, setStarting] = useState<ComparisonStrategy | null>(null);
  const [error, setError] = useState<ActionError | null>(null);
  // A selection already exists: offer to restart it from this strategy.
  const [restart, setRestart] = useState<ComparisonStrategy | null>(null);

  async function start(strategy: ComparisonStrategy, replace = false) {
    setStarting(strategy);
    setError(null);
    try {
      await api.startSelection(listId, run.id, strategy, replace);
      router.push(`/lists/${listId}/comparisons/${run.id}/selection`);
    } catch (failure) {
      if (isApiError(failure) && failure.code === 'SELECTION_EXISTS') {
        setRestart(strategy);
      } else {
        setError(toActionError(failure));
      }
      setStarting(null);
    }
  }

  return (
    <>
      <RunWarnings run={run} />
      {error ? <ErrorAlert error={error} /> : null}
      <div className="grid gap-4 lg:grid-cols-2" data-testid="strategies">
        {(
          [
            ['MIN_COST', run.strategies.minCost],
            ['MIN_SUPPLIERS', run.strategies.minSuppliers],
          ] as const
        ).map(([strategy, outcome]) => (
          <StrategyCard
            key={strategy}
            strategy={strategy}
            outcome={outcome}
            action={
              <Button
                className="w-fit"
                variant="outline"
                disabled={starting !== null}
                onClick={() => void start(strategy)}
                aria-label={`Usar «${STRATEGY_LABELS[strategy]}» como punto de partida de la selección`}
              >
                {starting === strategy
                  ? 'Creando selección…'
                  : 'Usar como punto de partida'}
              </Button>
            }
          />
        ))}
      </div>
      <RunItems run={run} />
      <AlertDialog
        open={restart !== null}
        onOpenChange={(open) => {
          if (!open) setRestart(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Esta comparación ya tiene una selección
            </AlertDialogTitle>
            <AlertDialogDescription>
              Hay una sola selección por comparación. ¿Quieres reiniciarla desde
              «{restart ? STRATEGY_LABELS[restart] : ''}»? Se pierden tus
              ajustes manuales, y los borradores de solicitud de cotización
              quedarán marcados como «la selección cambió».
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const strategy = restart;
                setRestart(null);
                if (strategy) void start(strategy, true);
              }}
            >
              Reiniciar la selección
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
