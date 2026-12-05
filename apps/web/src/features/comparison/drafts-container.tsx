'use client';

import Link from 'next/link';
import { useCallback, useState } from 'react';
import { ConfirmButton } from '@/components/form/confirm-button';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { Button, buttonVariants } from '@/components/ui/button';
import { useResource } from '@/hooks/use-resource';
import { ErrorAlert } from '@/features/lists/error-alert';
import { toActionError, type ActionError } from '@/features/lists/errors';
import { isApiError } from '@/lib/api/client';
import { api } from '@/lib/api/endpoints';
import type { ComparisonRun, RfqDraft } from '@/lib/api/types';
import { errorMessage } from '@/lib/errors/messages';
import { DraftCard } from './draft-card';
import { DRAFT_NEVER_SENT, REGENERATE_WARNING } from './labels';
import { RunPage } from './run-page';

/**
 * The drafts of a request for a quote, one per supplier of the selection
 * (HU-048, HU-049). Nothing is sent: the user opens each draft in WhatsApp or
 * in their mail and sends it from there.
 */
export function DraftsContainer({
  listId,
  runId,
}: {
  listId: string;
  runId: string;
}) {
  return (
    <RunPage listId={listId} runId={runId} current="drafts">
      {({ run }) => <DraftsScreen listId={listId} run={run} />}
    </RunPage>
  );
}

function DraftsScreen({ listId, run }: { listId: string; run: ComparisonRun }) {
  const load = useCallback(
    (signal: AbortSignal) =>
      api.rfqDrafts(listId, run.id, { signal }).then((a) => a.drafts),
    [listId, run.id],
  );
  const { resource, reload } = useResource(load);
  const [drafts, setDrafts] = useState<RfqDraft[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ActionError | null>(null);
  const [needsSelection, setNeedsSelection] = useState(false);

  async function generate(confirmRegenerate: boolean) {
    setBusy(true);
    setError(null);
    setNeedsSelection(false);
    try {
      const answer = await api.generateDrafts(
        listId,
        run.id,
        confirmRegenerate,
      );
      setDrafts(answer.drafts);
    } catch (failure) {
      if (isApiError(failure) && failure.code === 'NO_SELECTION') {
        setNeedsSelection(true);
      }
      setError(toActionError(failure));
    } finally {
      setBusy(false);
    }
  }

  if (resource.status === 'loading') return <PageLoading />;
  if (resource.status === 'error') {
    return (
      <PageError message={errorMessage(resource.error)} onRetry={reload} />
    );
  }
  const current = drafts ?? resource.data;
  const regenerate = (
    <ConfirmButton
      label="Regenerar borradores"
      title="¿Regenerar los borradores?"
      description={REGENERATE_WARNING}
      confirmLabel="Regenerar y perder mis ediciones"
      variant="outline"
      disabled={busy}
      onConfirm={() => generate(true)}
    />
  );
  return (
    <div className="grid gap-4">
      <p
        className="rounded-md border p-3 text-sm text-muted-foreground"
        data-testid="never-sent"
      >
        {DRAFT_NEVER_SENT}
      </p>
      {error ? (
        <ErrorAlert error={error}>
          {needsSelection ? (
            <Link
              href={`/lists/${listId}/comparisons/${run.id}/selection`}
              className="underline underline-offset-4"
            >
              Ir a la selección
            </Link>
          ) : null}
        </ErrorAlert>
      ) : null}
      {current.length === 0 ? (
        <section
          className="grid gap-3 rounded-xl border p-4"
          data-testid="no-drafts"
        >
          <h2 className="font-heading text-lg">
            Todavía no hay solicitudes de cotización
          </h2>
          <p className="text-sm text-muted-foreground">
            Generamos un borrador por cada proveedor con ítems asignados en tu
            selección. Los ítems sin asignar no aparecen. El texto no incluye
            precios vistos en DentSupply ni tus datos o los de tu clínica:
            puedes agregarlos a mano.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              className="w-fit"
              disabled={busy}
              onClick={() => void generate(false)}
            >
              {busy ? 'Generando…' : 'Generar borradores'}
            </Button>
            <Link
              href={`/lists/${listId}/comparisons/${run.id}/selection`}
              className={buttonVariants({
                variant: 'outline',
                size: 'default',
              })}
            >
              Ver la selección
            </Link>
          </div>
        </section>
      ) : (
        <section className="grid gap-3" aria-labelledby="drafts-heading">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="drafts-heading" className="font-heading text-lg">
              Borradores por proveedor ({current.length})
            </h2>
            {regenerate}
          </div>
          <ul className="grid gap-4" aria-label="Borradores por proveedor">
            {current.map((draft) => (
              <DraftCard
                key={draft.id}
                listId={listId}
                runId={run.id}
                draft={draft}
              />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
