'use client';

import { useCallback, useState } from 'react';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { useResource } from '@/hooks/use-resource';
import { api } from '@/lib/api/endpoints';
import type { SupplierRequestInput } from '@/lib/api/types';
import { describeError, errorMessage } from '@/lib/errors/messages';
import { PanelFrame } from './panel-frame';
import { SupplierHome } from './panel-containers';
import { useMySupplier } from './supplier-provider';
import {
  SupplierRequestForm,
  SupplierRequestStatusView,
} from './supplier-views';

/**
 * The home of a SUPPLIER account: the panel summary when it has a supplier,
 * otherwise its latest request (or the form to send one).
 */
export function SupplierContainer() {
  const { supplier } = useMySupplier();
  return supplier ? (
    <PanelFrame title="Resumen">
      {(mine) => <SupplierHome supplier={mine} />}
    </PanelFrame>
  ) : (
    <RequestFlow />
  );
}

function RequestFlow() {
  const { reload: reloadSupplier } = useMySupplier();
  const load = useCallback(async (signal: AbortSignal) => {
    const { request } = await api.mySupplierRequest({ signal });
    return { request };
  }, []);
  const { resource, reload } = useResource(load);

  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState<string>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [actionError, setActionError] = useState<string>();
  const [status, setStatus] = useState<string>();

  async function submit(values: SupplierRequestInput) {
    setPending(true);
    setFormError(undefined);
    setFieldErrors({});
    setStatus(undefined);
    try {
      await api.submitSupplierRequest(values);
      reload();
      reloadSupplier();
    } catch (error) {
      const failure = describeError(error);
      setFieldErrors(failure.fields);
      setFormError(failure.formError);
    } finally {
      setPending(false);
    }
  }

  async function cancel(requestId: string) {
    setActionError(undefined);
    try {
      await api.cancelSupplierRequest(requestId);
      setStatus('La solicitud se canceló. Puedes enviar una nueva.');
      reload();
    } catch (error) {
      setActionError(errorMessage(error));
    }
  }

  if (resource.status === 'loading') return <PageLoading />;
  if (resource.status === 'error') {
    return (
      <PageError message={errorMessage(resource.error)} onRetry={reload} />
    );
  }
  const { request } = resource.data;
  const open = request?.status === 'PENDING';

  return (
    <div className="mx-auto grid w-full max-w-2xl gap-6">
      <h1 className="font-heading text-2xl font-semibold">Proveedor</h1>
      {request && request.status !== 'CANCELLED' ? (
        <SupplierRequestStatusView
          request={request}
          error={actionError}
          status={status}
          onCancel={() => cancel(request.id)}
        />
      ) : null}
      {!open ? (
        <div className="grid gap-4">
          {status ? <p role="status">{status}</p> : null}
          <p className="text-sm text-muted-foreground">
            Para publicar tu catálogo en DentSupply, envía una solicitud de
            proveedor. Hasta que sea aprobada, tu cuenta no tiene panel ni
            integraciones.
          </p>
          <SupplierRequestForm
            pending={pending}
            formError={formError}
            fieldErrors={fieldErrors}
            onSubmit={submit}
          />
        </div>
      ) : null}
    </div>
  );
}
