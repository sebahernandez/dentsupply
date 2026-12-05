'use client';

import { useCallback, useMemo, useState } from 'react';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { toAuditQuery } from '@/features/supplier/audit-container';
import {
  AuditFilters,
  AuditTable,
  EMPTY_AUDIT_FILTERS,
} from '@/features/supplier/audit-views';
import { useResource } from '@/hooks/use-resource';
import { api } from '@/lib/api/endpoints';
import { errorMessage } from '@/lib/errors/messages';

/**
 * HU-059: the platform audit. Only platform and supplier events; the API never
 * returns events about professionals' documents, lists, comparisons, RFQ or
 * searches.
 */
export function PlatformAuditContainer() {
  const [filters, setFilters] = useState(EMPTY_AUDIT_FILTERS);
  const [page, setPage] = useState(1);
  const query = useMemo(() => toAuditQuery(filters, page), [filters, page]);
  const load = useCallback(
    (signal: AbortSignal) => api.platformAudit(query, { signal }),
    [query],
  );
  const { resource, reload } = useResource(load);
  return (
    <div className="mx-auto grid w-full max-w-6xl gap-6">
      <h1 className="font-heading text-2xl font-semibold">Auditoría</h1>
      <p className="text-sm text-muted-foreground">
        Eventos de la plataforma y de los proveedores, de más nuevo a más
        antiguo, de a 50 por página. No incluye actividad privada de los
        profesionales.
      </p>
      <AuditFilters
        value={filters}
        onApply={(values) => {
          setFilters(values);
          setPage(1);
        }}
      />
      {resource.status === 'loading' ? <PageLoading /> : null}
      {resource.status === 'error' ? (
        <PageError message={errorMessage(resource.error)} onRetry={reload} />
      ) : null}
      {resource.status === 'ready' ? (
        <AuditTable data={resource.data} onPage={setPage} />
      ) : null}
    </div>
  );
}
