'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback, useMemo, useState } from 'react';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { useResource } from '@/hooks/use-resource';
import { api } from '@/lib/api/endpoints';
import type { CatalogQuery, MySupplier } from '@/lib/api/types';
import { errorMessage } from '@/lib/errors/messages';
import {
  CatalogFilters,
  CatalogTable,
  EMPTY_CATALOG_FILTERS,
  SyncErrorsView,
  SyncSourcesList,
  type CatalogFilterValues,
} from './catalog-views';
import { SubscriptionRequiredNotice } from './overview-views';
import { PanelFrame } from './panel-frame';
import { isSubscriptionActive } from './permissions';

/** Filters in the form the API takes (empty values are left out). */
export function toCatalogQuery(
  filters: CatalogFilterValues,
  page: number,
): CatalogQuery {
  return {
    page,
    ...(filters.state ? { state: filters.state } : {}),
    ...(filters.sourceId ? { sourceId: filters.sourceId } : {}),
    ...(filters.q ? { q: filters.q } : {}),
  };
}

/** HU-053: the supplier's own catalog, read only, for every role. */
export function CatalogContainer() {
  return (
    <PanelFrame title="Catálogo propio" wide>
      {(supplier) =>
        isSubscriptionActive(supplier.subscription) ? (
          <CatalogBody supplier={supplier} />
        ) : (
          <SubscriptionRequiredNotice
            subscription={supplier.subscription}
            role={supplier.role}
          />
        )
      }
    </PanelFrame>
  );
}

function CatalogBody({ supplier }: { supplier: MySupplier }) {
  const params = useSearchParams();
  const [filters, setFilters] = useState<CatalogFilterValues>({
    ...EMPTY_CATALOG_FILTERS,
    sourceId: params.get('sourceId') ?? '',
  });
  const [page, setPage] = useState(1);
  const [errorsSourceId, setErrorsSourceId] = useState<string | null>(
    params.get('sourceId'),
  );

  const loadSources = useCallback(
    (signal: AbortSignal) => api.supplierSources(supplier.id, { signal }),
    [supplier.id],
  );
  const sources = useResource(loadSources);

  const query = useMemo(() => toCatalogQuery(filters, page), [filters, page]);
  const loadCatalog = useCallback(
    (signal: AbortSignal) =>
      api.supplierCatalog(supplier.id, query, { signal }),
    [supplier.id, query],
  );
  const catalog = useResource(loadCatalog);

  const loadErrors = useCallback(
    async (signal: AbortSignal) =>
      errorsSourceId
        ? api.supplierSyncErrors(supplier.id, errorsSourceId, { signal })
        : null,
    [supplier.id, errorsSourceId],
  );
  const syncErrors = useResource(loadErrors);

  const sourceList =
    sources.resource.status === 'ready' ? sources.resource.data.sources : [];

  return (
    <div className="grid gap-6">
      <CatalogFilters
        sources={sourceList}
        value={filters}
        onApply={(values) => {
          setFilters(values);
          setPage(1);
        }}
      />
      {catalog.resource.status === 'loading' ? <PageLoading /> : null}
      {catalog.resource.status === 'error' ? (
        <PageError
          message={errorMessage(catalog.resource.error)}
          onRetry={catalog.reload}
        />
      ) : null}
      {catalog.resource.status === 'ready' ? (
        <CatalogTable data={catalog.resource.data} onPage={setPage} />
      ) : null}
      <SyncSourcesList
        sources={sourceList}
        selectedId={errorsSourceId}
        onSelect={setErrorsSourceId}
      />
      {errorsSourceId && syncErrors.resource.status === 'loading' ? (
        <PageLoading />
      ) : null}
      {syncErrors.resource.status === 'error' ? (
        <PageError
          message={errorMessage(syncErrors.resource.error)}
          onRetry={syncErrors.reload}
        />
      ) : null}
      {syncErrors.resource.status === 'ready' && syncErrors.resource.data ? (
        <SyncErrorsView data={syncErrors.resource.data} />
      ) : null}
    </div>
  );
}
