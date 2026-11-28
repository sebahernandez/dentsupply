'use client';

import Link from 'next/link';
import { useCallback, useState } from 'react';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { ReasonForm } from '@/components/form/reason-form';
import { SectionCard } from '@/components/layout/section-card';
import { useFormAction } from '@/hooks/use-form-action';
import { useResource } from '@/hooks/use-resource';
import { api } from '@/lib/api/endpoints';
import type { PermissionBasis } from '@/lib/api/types';
import { errorMessage } from '@/lib/errors/messages';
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
      return { source, urls };
    },
    [sourceId],
  );
  const { resource, reload } = useResource(load);
  const [urlStatus, setUrlStatus] = useState<string>();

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

  if (resource.status === 'loading') return <PageLoading />;
  if (resource.status === 'error') {
    return (
      <PageError message={errorMessage(resource.error)} onRetry={reload} />
    );
  }
  const { source, urls } = resource.data;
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
      <RunsTable runs={source.recentRuns} />
    </div>
  );
}
