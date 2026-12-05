import Link from 'next/link';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { ComparisonControls } from '@/features/comparison/controls';
import { ItemComparisonControls } from '@/features/comparison/item-comparison-controls';
import { OfferApprovalActions } from '@/features/comparison/offer-approval-actions';
import type {
  ListVersionEntry,
  ListVersionView,
  VersionItemView,
} from '@/lib/api/types';
import { formatDateTime } from '@/lib/format';
import { ErrorAlert } from './error-alert';
import type { ActionError } from './errors';
import { ItemOrigin } from './item-evidence';
import { ItemSearchBlock } from './item-search-results';
import { describeItemSearch } from './item-search-state';
import {
  NO_BRAND,
  NO_CODE,
  NO_QUANTITY,
  NO_UNIT,
  VERSION_SEARCH_LABELS,
  displayQuantity,
} from './labels';

export const isSearchRunning = (
  version: Pick<ListVersionView, 'searchStatus'>,
) => version.searchStatus === 'PENDING' || version.searchStatus === 'RUNNING';

/**
 * State of the offer search of the version, announced politely (HU-021). The
 * search runs in the background: this is what the owner sees meanwhile.
 */
export function SearchStatusBanner({
  version,
  refreshFailed,
  refreshing,
  error,
  onRefresh,
}: {
  version: ListVersionView;
  refreshFailed: boolean;
  /** A refresh request is on its way. */
  refreshing: boolean;
  error: ActionError | null;
  onRefresh: () => void;
}) {
  const { searchStatus, searchProgress } = version;
  const running = isSearchRunning(version);
  // Items that are being searched again keep their previous results.
  const keepsPrevious = version.items.some(
    (item) => item.searchStatus === 'PENDING' && item.search !== null,
  );
  return (
    <section
      className="grid gap-3 rounded-xl border p-4"
      aria-labelledby="search-status-heading"
      data-testid="search-status"
      data-status={searchStatus}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="search-status-heading" className="font-heading text-lg">
          Búsqueda de ofertas
        </h2>
        <Badge
          variant={searchStatus === 'FAILED' ? 'destructive' : 'secondary'}
          data-testid="search-status-label"
        >
          {VERSION_SEARCH_LABELS[searchStatus]}
        </Badge>
      </div>
      <div role="status" aria-live="polite" className="grid gap-2 text-sm">
        {running ? (
          <>
            <p data-testid="search-progress">
              {keepsPrevious
                ? 'Actualizando los resultados'
                : 'Buscando ofertas'}
              : {searchProgress.done} de {searchProgress.total} ítems listos.
              Esta pantalla se actualiza sola.
            </p>
            <progress
              className="h-2 w-full"
              max={searchProgress.total}
              value={searchProgress.done}
              aria-label="Avance de la búsqueda"
            />
            {keepsPrevious ? (
              <p className="text-muted-foreground">
                Cada ítem sigue mostrando sus resultados anteriores, con la
                fecha de su última búsqueda, hasta que lleguen los nuevos.
              </p>
            ) : null}
          </>
        ) : null}
        {searchStatus === 'DONE' ? (
          <p data-testid="search-done">
            Todos los ítems tienen su búsqueda
            {version.searchedAt
              ? `, actualizada el ${formatDateTime(version.searchedAt)}`
              : ''}
            .
          </p>
        ) : null}
        {searchStatus === 'PARTIAL' ? (
          <p data-testid="search-partial">
            Pudimos buscar {searchProgress.done} de {searchProgress.total}{' '}
            ítems. {searchProgress.total - searchProgress.done} no se pudieron
            buscar todavía; conservamos los resultados que sí tenemos.
          </p>
        ) : null}
        {refreshFailed ? (
          <p className="text-muted-foreground">
            No pudimos actualizar el estado. Reintentando…
          </p>
        ) : null}
      </div>
      {searchStatus === 'FAILED' ? (
        <Alert variant="destructive" role="alert" data-testid="search-failed">
          <AlertTitle>No pudimos buscar las ofertas de esta versión</AlertTitle>
          <AlertDescription className="grid gap-1">
            <span>
              Tus ítems están guardados y no se modificaron. Puedes volver a
              intentarlo.
            </span>
            {version.searchFailureReference ? (
              <span className="text-xs">
                Código de referencia:{' '}
                <code data-testid="search-failure-reference">
                  {version.searchFailureReference}
                </code>
              </span>
            ) : null}
          </AlertDescription>
        </Alert>
      ) : null}
      {error ? <ErrorAlert error={error} /> : null}
      <Button
        className="w-fit"
        variant={searchStatus === 'DONE' ? 'outline' : 'default'}
        disabled={running || refreshing}
        onClick={onRefresh}
      >
        {refreshing
          ? 'Actualizando…'
          : searchStatus === 'PARTIAL' || searchStatus === 'FAILED'
            ? 'Reintentar los que faltan'
            : 'Actualizar resultados'}
      </Button>
      <p className="text-xs text-muted-foreground">
        Actualizar busca de nuevo en el catálogo actual sin modificar los ítems
        de esta versión.
      </p>
    </section>
  );
}

/** Versions of the list, to open any of them read-only (HU-022). */
export function VersionsNav({
  listId,
  versions,
  current,
}: {
  listId: string;
  versions: ListVersionEntry[];
  current: number;
}) {
  return (
    <nav aria-label="Versiones de la lista" data-testid="versions-nav">
      <ul className="flex flex-wrap gap-2">
        {versions.map((entry) => (
          <li key={entry.number}>
            <Link
              href={`/lists/${listId}/versions/${entry.number}`}
              aria-current={entry.number === current ? 'page' : undefined}
              className={`inline-flex flex-col rounded-lg border px-2.5 py-1 text-sm ${
                entry.number === current ? 'bg-muted' : 'hover:bg-muted'
              }`}
            >
              <span className="font-medium">Versión {entry.number}</span>
              <span className="text-xs text-muted-foreground">
                {entry.itemCount} {entry.itemCount === 1 ? 'ítem' : 'ítems'} ·{' '}
                {formatDateTime(entry.confirmedAt)}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function VersionItem({
  item,
  canReport,
  controls,
}: {
  item: VersionItemView;
  canReport: boolean;
  controls?: ComparisonControls;
}) {
  const state = describeItemSearch(item);
  return (
    <li
      id={`item-${item.id}`}
      className="grid gap-2.5 rounded-xl border p-3"
      data-testid="version-item"
      data-search-status={item.searchStatus}
      data-position={item.position}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 className="font-medium break-words">
          <span className="mr-2 text-xs font-normal text-muted-foreground">
            #{item.position}
          </span>
          {item.description}
        </h3>
        {item.source === 'MANUAL' ? (
          <Badge variant="outline">Agregado a mano</Badge>
        ) : null}
      </div>
      <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
        {(
          [
            ['Cantidad', displayQuantity(item.quantity), NO_QUANTITY],
            ['Unidad', item.unit, NO_UNIT],
            ['Marca', item.brand, NO_BRAND],
            ['Código', item.code, NO_CODE],
          ] as const
        ).map(([label, value, empty]) => (
          <div key={label} className="grid gap-0.5">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd
              className={value === null ? 'text-muted-foreground' : undefined}
            >
              {value ?? empty}
            </dd>
          </div>
        ))}
      </dl>
      {controls ? (
        <ItemComparisonControls itemId={item.id} controls={controls} />
      ) : null}
      <ItemSearchBlock
        state={state}
        canReport={canReport}
        renderOfferActions={
          controls
            ? (offer) => (
                <OfferApprovalActions
                  offer={offer}
                  itemId={item.id}
                  itemDescription={item.description}
                  controls={controls}
                />
              )
            : undefined
        }
      />
      <ItemOrigin item={item} />
    </li>
  );
}

/** A confirmed version, read only, with the search state of every item. */
export function VersionItems({
  items,
  canReport,
  controls,
}: {
  items: VersionItemView[];
  canReport: boolean;
  /** Approvals and variant choices, once the search has finished (HU-046). */
  controls?: ComparisonControls;
}) {
  return (
    <section className="grid gap-3" aria-labelledby="version-items-heading">
      <h2 id="version-items-heading" className="font-heading text-lg">
        Ítems de la versión
      </h2>
      <ul className="grid gap-3" aria-label="Ítems de la versión">
        {items.map((item) => (
          <VersionItem
            key={item.position}
            item={item}
            canReport={canReport}
            controls={controls}
          />
        ))}
      </ul>
    </section>
  );
}
