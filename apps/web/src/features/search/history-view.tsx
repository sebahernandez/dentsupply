import { ConfirmButton } from '@/components/form/confirm-button';
import { Button } from '@/components/ui/button';
import { fieldLabel } from '@/features/catalog-review/labels';
import type { HistoryEntry, SearchFilters } from '@/lib/api/types';
import { formatDateTime } from '@/lib/format';
import { describeResultCount } from './labels';

export const EMPTY_HISTORY = 'Aún no tienes búsquedas en tu historial.';

/** "Marca: marca-a · Tono: A2" for the filters a search was made with. */
export function describeFilters(filters: SearchFilters): string | null {
  const parts = [
    ...(filters.brand ? [`Marca: ${filters.brand}`] : []),
    ...Object.entries(filters.attributes ?? {}).map(
      ([key, value]) => `${fieldLabel(key)}: ${value}`,
    ),
  ];
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** The private history of the signed-in user (HU-003), newest first. */
export function HistoryList({
  entries,
  busyId,
  deleting,
  onRerun,
  onDelete,
  onDeleteAll,
}: {
  entries: HistoryEntry[];
  /** Entry being repeated or deleted. */
  busyId: string | null;
  deleting: boolean;
  onRerun: (entry: HistoryEntry) => void;
  onDelete: (entry: HistoryEntry) => void;
  onDeleteAll: () => Promise<void>;
}) {
  if (entries.length === 0) {
    return (
      <p
        className="rounded-xl border p-6 text-sm text-muted-foreground"
        data-testid="history-empty"
      >
        {EMPTY_HISTORY}
      </p>
    );
  }
  return (
    <div className="grid gap-4">
      <div className="flex justify-end">
        <ConfirmButton
          label="Borrar todo el historial"
          title="¿Borrar todo tu historial?"
          description="Se eliminarán todas tus búsquedas guardadas de forma definitiva. No se puede deshacer."
          confirmLabel="Borrar todo"
          onConfirm={onDeleteAll}
          disabled={deleting}
        />
      </div>
      <ul className="grid gap-3" aria-label="Historial de búsquedas">
        {entries.map((entry) => {
          const filters = describeFilters(entry.filters);
          const busy = busyId === entry.id;
          return (
            <li
              key={entry.id}
              className="grid gap-2 rounded-xl border p-4"
              data-testid="history-entry"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <p className="font-medium break-words">{entry.queryText}</p>
                <span className="text-xs text-muted-foreground">
                  {formatDateTime(entry.createdAt)}
                </span>
              </div>
              <p className="text-sm text-muted-foreground">
                {describeResultCount(entry.resultCount)}
                {filters ? ` · ${filters}` : ''}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  onClick={() => onRerun(entry)}
                  disabled={busy || deleting}
                  aria-label={`Repetir la búsqueda «${entry.queryText}»`}
                >
                  {busy ? 'Buscando…' : 'Repetir búsqueda'}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onDelete(entry)}
                  disabled={busy || deleting}
                  aria-label={`Eliminar la búsqueda «${entry.queryText}»`}
                >
                  Eliminar
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
