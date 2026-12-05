'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Button, buttonVariants } from '@/components/ui/button';
import { ErrorAlert } from '@/features/lists/error-alert';
import { toActionError, type ActionError } from '@/features/lists/errors';
import { isApiError } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import type { VersionSearchStatus } from '@/lib/api/types';

const IN_PROGRESS =
  'La búsqueda de esta versión sigue en curso. Espera a que termine para compararla.';
const OUTDATED_HINT =
  'Usa «Actualizar resultados» en la sección de búsqueda y vuelve a comparar.';

/**
 * "Comparar" for a confirmed version (HU-043). It compares the offers saved
 * in the version, not the current catalog, and every click creates a new
 * comparison: the previous ones stay untouched in the history.
 */
export function ComparePanel({
  listId,
  number,
  searchStatus,
}: {
  listId: string;
  number: number;
  searchStatus: VersionSearchStatus;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ActionError | null>(null);
  const [outdated, setOutdated] = useState(false);
  const running = searchStatus === 'PENDING' || searchStatus === 'RUNNING';

  async function compare() {
    setPending(true);
    setError(null);
    setOutdated(false);
    try {
      const { run } = await api.compareVersion(listId, number);
      router.push(`/lists/${listId}/comparisons/${run.id}`);
    } catch (failure) {
      if (isApiError(failure) && failure.code === 'SEARCH_IN_PROGRESS') {
        setError({ message: IN_PROGRESS, reference: null });
      } else {
        setOutdated(
          isApiError(failure) && failure.code === 'SEARCH_RESULTS_OUTDATED',
        );
        setError(toActionError(failure));
      }
      setPending(false);
    }
  }

  return (
    <section
      className="grid gap-3 rounded-xl border p-4"
      aria-labelledby="compare-heading"
      data-testid="compare-panel"
    >
      <h2 id="compare-heading" className="font-heading text-lg">
        Comparar ofertas
      </h2>
      <p className="text-sm text-muted-foreground">
        Compara las ofertas guardadas en esta versión con dos estrategias: menor
        costo y menos proveedores. No consulta el catálogo actual: para comparar
        con precios actuales, actualiza antes los resultados. Cada vez que
        comparas se crea una comparación nueva y las anteriores se conservan.
      </p>
      {running ? (
        <p className="text-sm" data-testid="compare-waiting">
          {IN_PROGRESS}
        </p>
      ) : null}
      {searchStatus === 'PARTIAL' || searchStatus === 'FAILED' ? (
        <p className="text-sm" data-testid="compare-partial">
          La búsqueda quedó incompleta: los ítems sin búsqueda figurarán como
          «sin búsqueda», no como «sin ofertas».
        </p>
      ) : null}
      {error ? (
        <ErrorAlert error={error}>
          {outdated ? <span>{OUTDATED_HINT}</span> : null}
        </ErrorAlert>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button disabled={running || pending} onClick={() => void compare()}>
          {pending ? 'Comparando…' : 'Comparar esta versión'}
        </Button>
        <Link
          href={`/lists/${listId}/comparisons`}
          className={buttonVariants({ variant: 'outline' })}
        >
          Ver comparaciones anteriores
        </Link>
      </div>
    </section>
  );
}
