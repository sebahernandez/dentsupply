import type { ListSummaryView } from '@/lib/api/types';
import { LIST_STATUS_HELP, LIST_STATUS_LABELS } from './labels';

const PROGRESS_UNITS: Record<string, string> = {
  pages: 'páginas',
  rows: 'filas',
};

/**
 * Visible processing state of an upload (HU-017), announced politely as it
 * changes. There are no emails: the status lives on the platform.
 */
export function ProcessingPanel({
  list,
  refreshFailed,
}: {
  list: Pick<ListSummaryView, 'status' | 'progress'>;
  refreshFailed: boolean;
}) {
  const { progress } = list;
  const unit = progress?.unit ? (PROGRESS_UNITS[progress.unit] ?? '') : '';
  return (
    <section
      className="grid gap-2 rounded-xl border p-4"
      aria-labelledby="processing-heading"
      data-testid="processing"
      data-status={list.status}
    >
      <h2 id="processing-heading" className="font-heading text-lg">
        {LIST_STATUS_LABELS[list.status]}
      </h2>
      <div role="status" aria-live="polite" className="grid gap-2 text-sm">
        <p data-testid="processing-status">
          {LIST_STATUS_HELP[list.status]} Esta pantalla se actualiza sola, no
          necesitas recargarla.
        </p>
        {progress ? (
          <>
            <p data-testid="processing-progress">
              Leídos {progress.done} de {progress.total}
              {unit ? ` ${unit}` : ''}
            </p>
            <progress
              className="h-2 w-full"
              max={progress.total}
              value={progress.done}
              aria-label="Avance de la lectura"
            />
          </>
        ) : null}
        {refreshFailed ? (
          <p className="text-muted-foreground">
            No pudimos actualizar el estado. Reintentando…
          </p>
        ) : null}
      </div>
    </section>
  );
}
