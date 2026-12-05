'use client';

import { useRef, type FormEvent } from 'react';
import { SelectField, TextField } from '@/components/form/fields';
import { Pagination } from '@/components/layout/pagination';
import { SectionCard } from '@/components/layout/section-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type {
  CatalogPage,
  PublicationState,
  SupplierSource,
  SyncErrors,
} from '@/lib/api/types';
import { formatDateTime } from '@/lib/format';
import {
  CLASSIFICATION_LABELS,
  PUBLICATION_STATE_LABELS,
  describePrice,
  describeStock,
} from './catalog-format';
import {
  SOURCE_KIND_LABELS,
  SYNC_STATUS_LABELS,
  describeErrorCode,
} from './labels';

export interface CatalogFilterValues {
  state: PublicationState | '';
  sourceId: string;
  q: string;
}

export const EMPTY_CATALOG_FILTERS: CatalogFilterValues = {
  state: '',
  sourceId: '',
  q: '',
};

/** State, source and title/code filters (HU-053); applying returns to page 1. */
export function CatalogFilters({
  sources,
  value,
  onApply,
}: {
  sources: Pick<SupplierSource, 'id' | 'name'>[];
  value: CatalogFilterValues;
  onApply: (values: CatalogFilterValues) => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    onApply({
      state: String(data.get('state') ?? '') as PublicationState | '',
      sourceId: String(data.get('sourceId') ?? ''),
      q: String(data.get('q') ?? '').trim(),
    });
  }
  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      aria-label="Filtros del catálogo"
      className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
    >
      <SelectField name="state" label="Estado" defaultValue={value.state}>
        <option value="">Todos</option>
        {(Object.keys(PUBLICATION_STATE_LABELS) as PublicationState[]).map(
          (state) => (
            <option key={state} value={state}>
              {PUBLICATION_STATE_LABELS[state]}
            </option>
          ),
        )}
      </SelectField>
      <SelectField name="sourceId" label="Fuente" defaultValue={value.sourceId}>
        <option value="">Todas</option>
        {sources.map((source) => (
          <option key={source.id} value={source.id}>
            {source.name}
          </option>
        ))}
      </SelectField>
      <TextField
        name="q"
        label="Buscar por título o código"
        defaultValue={value.q}
        maxLength={100}
        className="lg:col-span-2"
      />
      <div className="flex gap-2 sm:col-span-2 lg:col-span-4">
        <Button type="submit" size="sm">
          Filtrar
        </Button>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            formRef.current?.reset();
            onApply(EMPTY_CATALOG_FILTERS);
          }}
        >
          Limpiar filtros
        </Button>
      </div>
    </form>
  );
}

const STATE_VARIANT: Record<PublicationState, 'secondary' | 'outline'> = {
  CURRENT: 'secondary',
  NOT_CURRENT: 'outline',
  IN_REVIEW: 'outline',
};

/** One page of the supplier's publications, read only (HU-053). */
export function CatalogTable({
  data,
  onPage,
}: {
  data: CatalogPage;
  onPage: (page: number) => void;
}) {
  return (
    <SectionCard
      title="Publicaciones"
      description="Solo lectura: corrige tus datos en tu tienda. Las asociaciones al catálogo las corrige el equipo de DentSupply."
    >
      {data.items.length === 0 ? (
        <p
          className="text-sm text-muted-foreground"
          data-testid="catalog-empty"
        >
          {data.total === 0
            ? 'No hay publicaciones con estos filtros.'
            : 'No hay publicaciones en esta página.'}
        </p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Título</TableHead>
              <TableHead>Código</TableHead>
              <TableHead>Marca</TableHead>
              <TableHead>Precio</TableHead>
              <TableHead>Stock</TableHead>
              <TableHead>Fuente</TableHead>
              <TableHead>Última verificación</TableHead>
              <TableHead>Estado</TableHead>
              <TableHead>Clasificación</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {data.items.map((item) => (
              <TableRow key={item.id} data-testid="publication-row">
                <TableCell className="max-w-64 whitespace-normal font-medium">
                  {item.title ?? 'Sin título'}
                </TableCell>
                <TableCell>{item.code ?? '—'}</TableCell>
                <TableCell>{item.brand ?? '—'}</TableCell>
                <TableCell>{describePrice(item)}</TableCell>
                <TableCell>{describeStock(item.stock)}</TableCell>
                <TableCell>{item.source.name}</TableCell>
                <TableCell>
                  {item.lastVerifiedAt
                    ? formatDateTime(item.lastVerifiedAt)
                    : '—'}
                </TableCell>
                <TableCell>
                  <Badge variant={STATE_VARIANT[item.state]}>
                    {PUBLICATION_STATE_LABELS[item.state]}
                  </Badge>
                </TableCell>
                <TableCell>
                  {CLASSIFICATION_LABELS[item.classification]}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      <Pagination
        page={data.page}
        totalPages={data.totalPages}
        total={data.total}
        onPage={onPage}
      />
    </SectionCard>
  );
}

/** The sources, each with a button to read the errors of its last sync. */
export function SyncSourcesList({
  sources,
  selectedId,
  onSelect,
}: {
  sources: SupplierSource[];
  selectedId: string | null;
  onSelect: (sourceId: string) => void;
}) {
  return (
    <SectionCard
      title="Errores de sincronización por fuente"
      description="La última sincronización terminada de cada fuente, con sus ítems con error."
    >
      {sources.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Aún no hay fuentes conectadas.
        </p>
      ) : (
        <ul className="grid gap-2">
          {sources.map((source) => (
            <li
              key={source.id}
              className="flex flex-wrap items-center justify-between gap-2 text-sm"
              data-testid="sync-source"
            >
              <span>
                {source.name} · {SOURCE_KIND_LABELS[source.kind]} ·{' '}
                {source.lastSync
                  ? SYNC_STATUS_LABELS[source.lastSync.status]
                  : 'Sin sincronizar'}
              </span>
              <Button
                variant={selectedId === source.id ? 'secondary' : 'outline'}
                size="sm"
                aria-pressed={selectedId === source.id}
                aria-label={`Ver errores de ${source.name}`}
                onClick={() => onSelect(source.id)}
              >
                Ver errores
              </Button>
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}

function durationText(ms: number | null): string {
  if (ms === null) return '—';
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

/** Status, dates, duration, codes and failed items: no secrets, no content. */
export function SyncErrorsView({ data }: { data: SyncErrors }) {
  const { lastSync } = data;
  return (
    <SectionCard
      title={`Última sincronización de ${data.source.name}`}
      description={SOURCE_KIND_LABELS[data.source.kind]}
    >
      {!lastSync ? (
        <p className="text-sm text-muted-foreground" data-testid="sync-never">
          Esta fuente aún no termina ninguna sincronización.
        </p>
      ) : (
        <div className="grid gap-4" data-testid="sync-errors">
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">Estado</dt>
              <dd>{SYNC_STATUS_LABELS[lastSync.status]}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Inicio</dt>
              <dd>{formatDateTime(lastSync.startedAt)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Término</dt>
              <dd>
                {lastSync.finishedAt
                  ? formatDateTime(lastSync.finishedAt)
                  : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Duración</dt>
              <dd>{durationText(lastSync.durationMs)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Ítems con error</dt>
              <dd data-testid="error-count">{lastSync.errorCount}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">Códigos de error</dt>
              <dd>
                {Object.keys(lastSync.errorCodes).length === 0 &&
                !lastSync.errorCode
                  ? 'Ninguno'
                  : [
                      ...(lastSync.errorCode ? [lastSync.errorCode] : []),
                      ...Object.entries(lastSync.errorCodes).map(
                        ([code, count]) => `${code} (${count})`,
                      ),
                    ].join(', ')}
              </dd>
            </div>
          </dl>
          {lastSync.errorCode ? (
            <p className="text-sm">{describeErrorCode(lastSync.errorCode)}</p>
          ) : null}
          {data.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No hay ítems con error en esta sincronización.
            </p>
          ) : (
            <div className="grid gap-2">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Identificador o URL</TableHead>
                    <TableHead>Código</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.items.map((item, index) => (
                    <TableRow
                      key={`${item.ref}-${index}`}
                      data-testid="error-item"
                    >
                      <TableCell className="break-all">{item.ref}</TableCell>
                      <TableCell>{item.code}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {data.itemsListed < lastSync.errorCount ? (
                <p className="text-xs text-muted-foreground">
                  Se listan {data.itemsListed} de {lastSync.errorCount} ítems
                  con error.
                </p>
              ) : null}
            </div>
          )}
        </div>
      )}
    </SectionCard>
  );
}
