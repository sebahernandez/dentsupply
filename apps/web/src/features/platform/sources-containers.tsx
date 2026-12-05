'use client';

import Link from 'next/link';
import { useCallback, useState } from 'react';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { StatusMessage } from '@/components/form/fields';
import { ReasonForm } from '@/components/form/reason-form';
import { SectionCard } from '@/components/layout/section-card';
import { useFormAction } from '@/hooks/use-form-action';
import { useResource } from '@/hooks/use-resource';
import { api } from '@/lib/api/endpoints';
import { ApiError, isApiError } from '@/lib/api/client';
import type { PermissionBasis } from '@/lib/api/types';
import { errorMessage } from '@/lib/errors/messages';
import { formatDateTime } from '@/lib/format';
import {
  describeSyncOutcome,
  describeSyncRateLimit,
} from '@/features/supplier/integration-health';
import {
  ActivateForm,
  EvidenceSection,
  RegisterSourceForm,
  RunsTable,
  SourceSummary,
  SourcesTable,
  UrlListEditor,
  type RegisterSourceValues,
} from './sources-views';

export function SourcesContainer() {
  const load = useCallback(async (signal: AbortSignal) => {
    const [sources, suppliers] = await Promise.all([
      api.staffSources(undefined, { signal }),
      api.staffSuppliers({ signal }),
    ]);
    return { sources: sources.sources, suppliers: suppliers.suppliers };
  }, []);
  const { resource, reload } = useResource(load);
  const register = useFormAction(
    useCallback(
      (values: RegisterSourceValues) => api.registerSource(values),
      [],
    ),
  );

  return (
    <div className="mx-auto grid w-full max-w-4xl gap-6">
      <h1 className="font-heading text-2xl font-semibold">Fuentes</h1>
      {resource.status === 'loading' ? <PageLoading /> : null}
      {resource.status === 'error' ? (
        <PageError message={errorMessage(resource.error)} onRetry={reload} />
      ) : null}
      {resource.status === 'ready' ? (
        <>
          <SourcesTable sources={resource.data.sources} />
          <RegisterSourceForm
            suppliers={resource.data.suppliers}
            pending={register.pending}
            formError={register.formError}
            fieldErrors={register.fieldErrors}
            onSubmit={async (values) => {
              const ok = await register.run(values);
              if (ok) reload();
              return ok;
            }}
          />
        </>
      ) : null}
    </div>
  );
}

export function SourceDetailContainer({ sourceId }: { sourceId: string }) {
  const load = useCallback(
    async (signal: AbortSignal) => {
      const { source } = await api.staffSource(sourceId, { signal });
      const urls =
        source.kind === 'PUBLIC'
          ? (await api.sourceUrls(sourceId, { signal })).urls
          : null;
      // The full history (the detail only carries the most recent runs).
      const { runs } = await api.sourceRuns(sourceId, { signal });
      return { source, urls, runs };
    },
    [sourceId],
  );
  const { resource, reload } = useResource(load);
  const [urlStatus, setUrlStatus] = useState<string>();
  const [syncStatus, setSyncStatus] = useState<string>();

  const activate = useFormAction(
    useCallback(
      (values: {
        basis: PermissionBasis;
        reference: string;
        verifiedAt?: string;
      }) => api.activateSource(sourceId, values),
      [sourceId],
    ),
  );
  const urlList = useFormAction(
    useCallback(
      (urls: string[]) => api.replaceSourceUrls(sourceId, urls),
      [sourceId],
    ),
  );

  /**
   * Staff "sync now" (HU-058): a rate-limited request says when it can be
   * asked again; a run in progress is returned instead of creating another.
   */
  async function syncNow(reason: string) {
    setSyncStatus(undefined);
    try {
      const result = await api.syncSourceNow(sourceId, reason);
      setSyncStatus(describeSyncOutcome(result, formatDateTime));
    } catch (error) {
      if (isApiError(error) && error.code === 'SYNC_RATE_LIMITED') {
        // `_` is the form-level slot of the API's field errors.
        throw new ApiError({
          status: error.status,
          code: error.code,
          message: error.message,
          fields: {
            _: [describeSyncRateLimit(error.extra.allowedAt, formatDateTime)],
          },
        });
      }
      throw error;
    }
  }

  if (resource.status === 'loading') return <PageLoading />;
  if (resource.status === 'error') {
    return (
      <PageError message={errorMessage(resource.error)} onRetry={reload} />
    );
  }
  const { source, urls, runs } = resource.data;
  const isPublic = source.kind === 'PUBLIC';
  const canActivate =
    isPublic &&
    (source.status === 'PENDING_VERIFICATION' || source.status === 'ACTIVE');

  return (
    <div className="mx-auto grid w-full max-w-4xl gap-6">
      <div className="grid gap-1">
        <Link
          href="/platform/sources"
          className="text-sm text-muted-foreground underline underline-offset-4"
        >
          Volver a fuentes
        </Link>
      </div>
      <SourceSummary source={source} />
      <EvidenceSection source={source} />
      {canActivate ? (
        <ActivateForm
          renew={source.status === 'ACTIVE'}
          pending={activate.pending}
          formError={activate.formError}
          fieldErrors={activate.fieldErrors}
          onSubmit={async (values) => {
            const ok = await activate.run(values);
            if (ok) reload();
            return ok;
          }}
        />
      ) : null}
      {source.status === 'ACTIVE' ? (
        <SectionCard
          title="Pausar la fuente"
          description="Detiene las sincronizaciones hasta que se reanude. El motivo queda en la auditoría."
        >
          <ReasonForm
            ariaLabel="Pausar la fuente"
            label="Motivo de la pausa"
            submitLabel="Pausar fuente"
            variant="destructive"
            action={(reason) => api.pauseSource(sourceId, reason)}
            onDone={reload}
          />
        </SectionCard>
      ) : null}
      {source.status === 'PAUSED' ? (
        <SectionCard
          title="Reanudar la fuente"
          description="Una fuente pública solo se reanuda con evidencia de permiso vigente."
        >
          <ReasonForm
            ariaLabel="Reanudar la fuente"
            label="Motivo de la reanudación"
            submitLabel="Reanudar fuente"
            action={(reason) => api.resumeSource(sourceId, reason)}
            onDone={reload}
          />
        </SectionCard>
      ) : null}
      {source.status === 'ACTIVE' ? (
        <SectionCard
          title="Sincronizar ahora"
          description={`Pide una sincronización inmediata. Límite: una cada ${isPublic ? '24 horas' : 'hora'} por fuente; si ya hay una en curso, se muestra esa. El motivo queda en la auditoría.`}
        >
          <StatusMessage tone="success">{syncStatus}</StatusMessage>
          <ReasonForm
            ariaLabel="Sincronizar ahora"
            label="Motivo de la sincronización"
            submitLabel="Sincronizar ahora"
            pendingLabel="Pidiendo…"
            action={syncNow}
            onDone={reload}
          />
        </SectionCard>
      ) : null}
      {source.status !== 'REVOKED' ? (
        <SectionCard
          title="Revocar la fuente"
          description={
            isPublic
              ? 'Se retiró el permiso: sus publicaciones dejan de estar vigentes de inmediato y habilitarla de nuevo requiere una nueva verificación. El motivo queda en la auditoría.'
              : 'Sus publicaciones dejan de estar vigentes de inmediato, se eliminan sus credenciales y queda «Requiere reconexión». Se avisa a los propietarios del proveedor con el motivo.'
          }
        >
          <ReasonForm
            ariaLabel="Revocar la fuente"
            label="Motivo de la revocación"
            submitLabel="Revocar fuente"
            variant="destructive"
            action={(reason) => api.revokeSource(sourceId, reason)}
            onDone={reload}
          />
        </SectionCard>
      ) : null}
      {isPublic && urls ? (
        <UrlListEditor
          value={urls}
          pending={urlList.pending}
          formError={urlList.formError}
          fieldErrors={urlList.fieldErrors}
          status={urlStatus}
          onSubmit={async (list) => {
            setUrlStatus(undefined);
            if (await urlList.run(list)) {
              setUrlStatus(
                list.length === 0
                  ? 'Lista eliminada: se usará el sitemap.'
                  : `Lista guardada: ${list.length} URLs.`,
              );
              reload();
            }
          }}
        />
      ) : null}
      <RunsTable runs={runs} />
    </div>
  );
}
