import Link from 'next/link';
import { ConfirmButton } from '@/components/form/confirm-button';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import type {
  ComparisonHistoryEntry,
  ComparisonStrategy,
  StrategySummary,
} from '@/lib/api/types';
import { formatDateTime } from '@/lib/format';
import {
  APPROXIMATE_LABEL,
  STRATEGY_LABELS,
  describeCoverage,
  describeSuppliers,
  formatClp,
} from './labels';

export const EMPTY_HISTORY =
  'Todavía no comparaste esta lista. Compara una versión confirmada para ver aquí sus resultados.';

export const DELETE_RUN_WARNING =
  'Se eliminarán esta comparación, su selección y sus borradores de solicitud de cotización de forma definitiva. Las demás comparaciones no cambian. No se puede deshacer.';

function StrategyLine({
  strategy,
  summary,
}: {
  strategy: ComparisonStrategy;
  summary: StrategySummary;
}) {
  return (
    <div className="grid gap-0.5" data-testid={`history-${strategy}`}>
      <dt className="text-xs text-muted-foreground">
        {STRATEGY_LABELS[strategy]}
        {summary.approximate ? ` (${APPROXIMATE_LABEL})` : ''}
      </dt>
      <dd className="text-sm">
        {describeCoverage(summary)} · {describeSuppliers(summary.supplierCount)}{' '}
        · {formatClp(summary.knownTotal)}
      </dd>
    </div>
  );
}

/** The comparisons of a list, newest first, as the API sorts them (HU-050). */
export function HistoryView({
  listId,
  entries,
  deletingId,
  onDelete,
}: {
  listId: string;
  entries: ComparisonHistoryEntry[];
  deletingId: string | null;
  onDelete: (entry: ComparisonHistoryEntry) => Promise<void>;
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
    <ul className="grid gap-3" aria-label="Comparaciones de la lista">
      {entries.map((entry) => (
        <li
          key={entry.id}
          className="grid gap-2 rounded-xl border p-4"
          data-testid="history-row"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <Link
              href={`/lists/${listId}/comparisons/${entry.id}`}
              className="font-medium underline-offset-4 hover:underline"
            >
              Comparación del {formatDateTime(entry.comparedAt)}
            </Link>
            <div className="flex flex-wrap gap-1.5">
              <Badge variant="secondary">Versión {entry.versionNumber}</Badge>
              {entry.hasSelection ? (
                <Badge variant="outline" data-testid="has-selection">
                  Con selección
                </Badge>
              ) : null}
              {entry.draftCount > 0 ? (
                <Badge variant="outline" data-testid="draft-count">
                  {entry.draftCount}{' '}
                  {entry.draftCount === 1 ? 'borrador' : 'borradores'}
                </Badge>
              ) : null}
            </div>
          </div>
          <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
            <StrategyLine strategy="MIN_COST" summary={entry.summary.minCost} />
            <StrategyLine
              strategy="MIN_SUPPLIERS"
              summary={entry.summary.minSuppliers}
            />
          </dl>
          <div className="flex flex-wrap gap-2">
            <Link
              href={`/lists/${listId}/comparisons/${entry.id}`}
              className={buttonVariants({ size: 'sm', variant: 'outline' })}
              aria-label={`Abrir la comparación del ${formatDateTime(entry.comparedAt)}`}
            >
              Abrir
            </Link>
            <ConfirmButton
              label="Eliminar"
              ariaLabel={`Eliminar la comparación del ${formatDateTime(entry.comparedAt)}`}
              title="¿Eliminar esta comparación?"
              description={DELETE_RUN_WARNING}
              confirmLabel="Eliminar comparación"
              disabled={deletingId === entry.id}
              onConfirm={() => onDelete(entry)}
            />
          </div>
        </li>
      ))}
    </ul>
  );
}
