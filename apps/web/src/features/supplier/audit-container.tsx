'use client';

import { useCallback, useMemo, useState } from 'react';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { useResource } from '@/hooks/use-resource';
import { api } from '@/lib/api/endpoints';
import type { AuditQuery } from '@/lib/api/types';
import { errorMessage } from '@/lib/errors/messages';
import { endOfDay, startOfDay } from './audit-format';
import {
  AuditFilters,
  AuditTable,
  EMPTY_AUDIT_FILTERS,
  type AuditFilterValues,
} from './audit-views';
import { PanelFrame } from './panel-frame';
import { abilitiesOf, isSubscriptionActive } from './permissions';
import { SubscriptionRequiredNotice } from './overview-views';

/** Filters in the form the API takes (empty values are left out). */
export function toAuditQuery(
  filters: AuditFilterValues,
  page: number,
): AuditQuery {
  return {
    page,
    ...(filters.from ? { from: startOfDay(filters.from) } : {}),
    ...(filters.to ? { to: endOfDay(filters.to) } : {}),
    ...(filters.action ? { action: filters.action } : {}),
    ...(filters.targetType ? { targetType: filters.targetType } : {}),
  };
}

/** HU-059: the OWNER's audit of the supplier, last 90 days, 50 per page. */
export function SupplierAuditContainer() {
  return (
    <PanelFrame title="Auditoría" wide>
      {(supplier) =>
        !abilitiesOf(supplier.role).seeAudit ? (
          <PageError message="Tu rol no permite ver la auditoría." />
        ) : !isSubscriptionActive(supplier.subscription) ? (
          <SubscriptionRequiredNotice
            subscription={supplier.subscription}
            role={supplier.role}
          />
        ) : (
          <AuditBody supplierId={supplier.id} />
        )
      }
    </PanelFrame>
  );
}

function AuditBody({ supplierId }: { supplierId: string }) {
  const [filters, setFilters] = useState(EMPTY_AUDIT_FILTERS);
  const [page, setPage] = useState(1);
  const query = useMemo(() => toAuditQuery(filters, page), [filters, page]);
  const load = useCallback(
    (signal: AbortSignal) => api.supplierAudit(supplierId, query, { signal }),
    [supplierId, query],
  );
  const { resource, reload } = useResource(load);
  return (
    <div className="grid gap-6">
      <p className="text-sm text-muted-foreground">
        Miembros, roles, integraciones y suscripción de tu proveedor en los
        últimos 90 días. Las acciones del equipo de DentSupply aparecen como
        «Staff de DentSupply». Nunca se guardan claves ni contenido original.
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
