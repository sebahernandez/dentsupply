'use client';

import { useId, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import {
  AlternativesSection,
  UnclassifiedGroup,
  VariantGroup,
} from '@/features/search/result-groups';
import { describeResultCount } from '@/features/search/labels';
import type { ItemSearch, SearchOffer } from '@/lib/api/types';
import { formatDateTime } from '@/lib/format';
import type { ItemSearchState } from './item-search-state';

function queryNote(search: ItemSearch): string | null {
  if (!search.query) return null;
  return search.query.by === 'CODE'
    ? `Se buscó por el código «${search.query.text}».`
    : `Se buscó por la descripción «${search.query.text}».`;
}

/**
 * The offers found for one item, with the same components as the search
 * screen (match level, price, stock and contact as the sources declared
 * them). Collapsed by default: a version can have many items.
 */
export function SearchResultsToggle({
  search,
  label,
  canReport,
  renderOfferActions,
}: {
  search: ItemSearch;
  label: string;
  canReport: boolean;
  renderOfferActions?: (offer: SearchOffer) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const view = search.view;
  if (!view) return null;
  const alternatives = view.alternatives.items;
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          variant="outline"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((value) => !value)}
        >
          {open
            ? 'Ocultar resultados'
            : `${label} (${describeResultCount(search.total)})`}
        </Button>
        <span className="text-xs text-muted-foreground">
          {queryNote(search)}
        </span>
      </div>
      {open ? (
        <div id={panelId} className="grid gap-3" data-testid="item-results">
          {view.results.map((group) =>
            group.kind === 'VARIANT' ? (
              <VariantGroup
                key={group.id}
                group={group}
                canReport={canReport}
                renderActions={renderOfferActions}
              />
            ) : (
              <UnclassifiedGroup
                key={group.id}
                group={group}
                canReport={canReport}
                renderActions={renderOfferActions}
              />
            ),
          )}
          {alternatives.length > 0 ? (
            <AlternativesSection
              items={alternatives}
              canReport={canReport}
              renderActions={renderOfferActions}
            />
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/** The search part of a version item, by state (see `describeItemSearch`). */
export function ItemSearchBlock({
  state,
  canReport,
  renderOfferActions,
}: {
  state: ItemSearchState;
  canReport: boolean;
  renderOfferActions?: (offer: SearchOffer) => ReactNode;
}) {
  const stamp = (iso: string | null) =>
    iso ? formatDateTime(iso) : 'fecha desconocida';
  switch (state.kind) {
    case 'PENDING':
      return (
        <p
          className="text-sm text-muted-foreground"
          data-testid="item-search-pending"
        >
          Búsqueda pendiente: todavía no buscamos ofertas para este ítem.
        </p>
      );
    case 'UPDATING':
      return (
        <div className="grid gap-2" data-testid="item-search-updating">
          <p className="text-sm font-medium">
            Actualizando… Última búsqueda: {stamp(state.previousDate)}.
          </p>
          {state.previous ? (
            <>
              <p className="text-xs text-muted-foreground">
                Mientras tanto ves los resultados anteriores, de esa fecha:
                precios y stock pueden haber cambiado.
              </p>
              <SearchResultsToggle
                search={state.previous}
                label="Resultados anteriores"
                canReport={canReport}
                renderOfferActions={renderOfferActions}
              />
            </>
          ) : null}
        </div>
      );
    case 'FAILED':
      return (
        <div className="grid gap-2" data-testid="item-search-failed">
          <p className="text-sm text-destructive">
            No pudimos buscar este ítem. Puedes reintentarlo con «Actualizar
            resultados».
          </p>
          {state.previous ? (
            <>
              <p className="text-xs text-muted-foreground">
                Se muestran los resultados anteriores, de la búsqueda del{' '}
                {stamp(state.previousDate)}: precios y stock pueden haber
                cambiado.
              </p>
              <SearchResultsToggle
                search={state.previous}
                label="Resultados anteriores"
                canReport={canReport}
                renderOfferActions={renderOfferActions}
              />
            </>
          ) : null}
        </div>
      );
    case 'RESULTS':
      return (
        <div className="grid gap-2" data-testid="item-search-results">
          <p className="text-xs text-muted-foreground">
            Buscado el {stamp(state.date)}. Precios y stock son los de esa
            búsqueda y pueden haber cambiado.
          </p>
          <SearchResultsToggle
            search={state.search}
            label="Ver resultados"
            canReport={canReport}
            renderOfferActions={renderOfferActions}
          />
        </div>
      );
    case 'NO_RESULTS':
      return (
        <div className="grid gap-1" data-testid="item-search-no-results">
          <p className="text-sm font-medium">
            Sin resultados en el catálogo (búsqueda del {stamp(state.date)}).
          </p>
          <p className="text-xs text-muted-foreground">
            {queryNote(state.search)}
          </p>
        </div>
      );
    case 'NOT_SEARCHABLE':
      // TODO(open question): the spec does not define copy for an item whose
      // text cannot be searched; this only states what the API reported.
      return (
        <p
          className="text-sm text-muted-foreground"
          data-testid="item-search-not-searchable"
        >
          No pudimos usar el texto de este ítem para buscar (búsqueda del{' '}
          {stamp(state.date)}).
        </p>
      );
    case 'UNKNOWN':
      return (
        <p
          className="text-sm text-muted-foreground"
          data-testid="item-search-unknown"
        >
          No tenemos el resultado de este ítem.
        </p>
      );
  }
}
