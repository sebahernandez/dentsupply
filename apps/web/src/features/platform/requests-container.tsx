'use client';

import { useCallback, useState } from 'react';
import { SelectField } from '@/components/form/fields';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { useResource } from '@/hooks/use-resource';
import { api } from '@/lib/api/endpoints';
import { ApiError, isApiError } from '@/lib/api/client';
import type { SupplierRequestStatus } from '@/lib/api/types';
import { errorMessage } from '@/lib/errors/messages';
import { STATUS_LABELS } from '@/features/supplier/supplier-views';
import { StaffRequestCard } from './requests-views';

type Filter = SupplierRequestStatus | 'ALL';

const FILTERS: Filter[] = [
  'PENDING',
  'APPROVED',
  'REJECTED',
  'CANCELLED',
  'ALL',
];

const FILTER_LABELS: Record<Filter, string> = {
  ...STATUS_LABELS,
  ALL: 'Todas (pendientes primero)',
};

/**
 * Two admins deciding at once: the loser gets a 409 and the request is already
 * decided (HU-057). Shown with its own copy, never as a generic failure.
 */
export async function decidingOnce<T>(decision: Promise<T>): Promise<T> {
  try {
    return await decision;
  } catch (error) {
    if (
      isApiError(error) &&
      error.status === 409 &&
      error.code === 'REQUEST_NOT_PENDING'
    ) {
      throw new ApiError({
        status: 409,
        code: 'REQUEST_ALREADY_DECIDED',
        message: error.message,
      });
    }
    throw error;
  }
}

/** HU-039: the queue, oldest first (the API orders it). */
export function RequestsContainer() {
  const [status, setStatus] = useState<Filter>('PENDING');
  const load = useCallback(
    (signal: AbortSignal) => api.staffSupplierRequests(status, { signal }),
    [status],
  );
  const { resource, reload } = useResource(load);

  return (
    <div className="mx-auto grid w-full max-w-3xl gap-6">
      <h1 className="font-heading text-2xl font-semibold">
        Solicitudes de proveedor
      </h1>
      <SelectField
        name="status"
        label="Estado"
        value={status}
        onChange={(event) => setStatus(event.target.value as Filter)}
        className="w-fit"
      >
        {FILTERS.map((value) => (
          <option key={value} value={value}>
            {FILTER_LABELS[value]}
          </option>
        ))}
      </SelectField>
      {resource.status === 'loading' ? <PageLoading /> : null}
      {resource.status === 'error' ? (
        <PageError message={errorMessage(resource.error)} onRetry={reload} />
      ) : null}
      {resource.status === 'ready' ? (
        resource.data.requests.length === 0 ? (
          <p className="rounded-lg border p-6 text-sm text-muted-foreground">
            No hay solicitudes en este estado.
          </p>
        ) : (
          <ol className="grid gap-4" aria-label="Solicitudes">
            {resource.data.requests.map((request) => (
              <StaffRequestCard
                key={request.id}
                request={request}
                onApprove={(note) =>
                  decidingOnce(
                    api.approveSupplierRequest(request.id, note.trim()),
                  )
                }
                onReject={(reason) =>
                  decidingOnce(api.rejectSupplierRequest(request.id, reason))
                }
                onDone={reload}
              />
            ))}
          </ol>
        )
      ) : null}
    </div>
  );
}
