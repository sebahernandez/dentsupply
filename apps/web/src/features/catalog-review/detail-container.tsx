'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { StatusMessage } from '@/components/form/fields';
import { NotFoundView } from '@/components/layout/not-found-view';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { SectionCard } from '@/components/layout/section-card';
import { Badge } from '@/components/ui/badge';
import { api } from '@/lib/api/endpoints';
import { isApiError } from '@/lib/api/client';
import type {
  NormalizationCorrectionInput,
  PublicationReviewDetail,
  VariantOption,
} from '@/lib/api/types';
import { describeError, errorMessage } from '@/lib/errors/messages';
import { formatDateTime } from '@/lib/format';
import {
  LinkCorrectionForm,
  NormalizationCorrectionForm,
  RevertButton,
  type FormState,
  type LinkSubmission,
} from './correction-forms';
import { CurrentLink, LinkHistory } from './history-views';
import { REASON_HELP, STATUS_LABELS, BRAND_MATCH_LABELS } from './labels';
import { NormalizationSummary } from './normalization-summary';
import { OfferSummary } from './offer-summary';
import { ReasonBadges } from './reason-badges';
import { ReviewGate } from './review-gate';
import { PriceHistory } from './price-history-view';
import { VersionsList } from './versions-view';

const IDLE: FormState = { pending: false, fieldErrors: {} };

function failedState(error: unknown): FormState {
  const failure = describeError(error);
  return {
    pending: false,
    formError: failure.formError,
    fieldErrors: failure.fields,
  };
}

export function DetailContainer({ publicationId }: { publicationId: string }) {
  return (
    <ReviewGate>
      <Detail publicationId={publicationId} />
    </ReviewGate>
  );
}

type Load =
  | { status: 'loading' }
  | { status: 'error'; error: unknown }
  | { status: 'ready'; detail: PublicationReviewDetail };

function Detail({ publicationId }: { publicationId: string }) {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [version, setVersion] = useState(0);
  const [notice, setNotice] = useState<string>();
  // Remounts the forms after a correction so they start empty again.
  const [updates, setUpdates] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api.reviewPublication(publicationId, { signal: controller.signal }).then(
      (detail) => {
        if (!controller.signal.aborted) setLoad({ status: 'ready', detail });
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setLoad({ status: 'error', error });
      },
    );
    return () => controller.abort();
  }, [publicationId, version]);

  /** Every correction answers with the refreshed detail. */
  const accept = useCallback(
    (detail: PublicationReviewDetail, message: string) => {
      setLoad({ status: 'ready', detail });
      setNotice(message);
      setUpdates((value) => value + 1);
    },
    [],
  );

  if (load.status === 'loading') return <PageLoading />;
  if (load.status === 'error') {
    if (isApiError(load.error) && load.error.status === 404) {
      return <NotFoundView />;
    }
    return (
      <PageError
        message={errorMessage(load.error)}
        onRetry={() => setVersion((value) => value + 1)}
      />
    );
  }
  return (
    <DetailView
      key={updates}
      detail={load.detail}
      notice={notice}
      onUpdated={accept}
    />
  );
}

function auditNotice(detail: PublicationReviewDetail, action: string): string {
  const latest = detail.links.find((link) => link.origin === 'MANUAL');
  return latest?.decidedBy
    ? `${action} Registrado por ${latest.decidedBy.name} el ${formatDateTime(latest.validFrom)}.`
    : action;
}

function DetailView({
  detail,
  notice,
  onUpdated,
}: {
  detail: PublicationReviewDetail;
  notice?: string;
  onUpdated: (detail: PublicationReviewDetail, message: string) => void;
}) {
  const { publication } = detail;
  const publicationId = publication.id;
  const current = detail.links.find((link) => link.validTo === null) ?? null;
  const hasOverride =
    Object.values(detail.normalization.override).some(
      (value) => value !== null,
    ) || detail.normalization.resolvedReasons.length > 0;

  // --- link correction ---
  const [linkState, setLinkState] = useState<FormState>(IDLE);
  const [query, setQuery] = useState('');
  const [variants, setVariants] = useState<VariantOption[]>([]);
  const [variantStatus, setVariantStatus] = useState<
    'loading' | 'ready' | 'error'
  >('loading');
  const [searchVersion, setSearchVersion] = useState(0);
  const [searchTerm, setSearchTerm] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    api.reviewVariants(searchTerm, { signal: controller.signal }).then(
      ({ variants: found }) => {
        if (controller.signal.aborted) return;
        setVariants(found);
        setVariantStatus('ready');
      },
      () => {
        if (!controller.signal.aborted) setVariantStatus('error');
      },
    );
    return () => controller.abort();
  }, [searchTerm, searchVersion]);

  function search() {
    setVariantStatus('loading');
    setSearchTerm(query);
    setSearchVersion((value) => value + 1);
  }

  async function submitLink(input: LinkSubmission) {
    setLinkState({ pending: true, fieldErrors: {} });
    try {
      const updated = await api.setPublicationLink(publicationId, input);
      setLinkState(IDLE);
      onUpdated(updated, auditNotice(updated, 'Asociación corregida.'));
    } catch (error) {
      setLinkState(failedState(error));
    }
  }

  // --- normalization correction ---
  const [normState, setNormState] = useState<FormState>(IDLE);
  async function submitNormalization(input: NormalizationCorrectionInput) {
    setNormState({ pending: true, fieldErrors: {} });
    try {
      const updated = await api.correctNormalization(publicationId, input);
      setNormState(IDLE);
      onUpdated(updated, 'Normalización corregida y auditada.');
    } catch (error) {
      setNormState(failedState(error));
    }
  }

  // --- reverts ---
  const [revertError, setRevertError] = useState<{
    target: 'LINK' | 'NORMALIZATION';
    message?: string;
    reason?: string;
  }>();
  async function revert(target: 'LINK' | 'NORMALIZATION', reason: string) {
    setRevertError(undefined);
    try {
      const updated = await api.revertDecision(publicationId, {
        target,
        reason,
      });
      onUpdated(
        updated,
        target === 'LINK'
          ? 'Decisión manual de asociación revertida. Vuelve a aplicar el matching automático.'
          : 'Correcciones de normalización revertidas.',
      );
      return true;
    } catch (error) {
      const failure = describeError(error);
      setRevertError({
        target,
        message: failure.formError,
        reason: failure.fields.reason,
      });
      return false;
    }
  }
  const revertFor = (target: 'LINK' | 'NORMALIZATION') =>
    revertError?.target === target ? revertError : undefined;

  const normalizationReasons = detail.reasons;

  return (
    <div className="grid gap-6">
      <div className="grid gap-1">
        <Link
          href="/catalog-review"
          className="text-sm text-muted-foreground underline underline-offset-4"
        >
          Revisión de catálogo
        </Link>
        <h1 className="font-heading text-2xl font-semibold break-words">
          {publication.title ?? 'Publicación sin título'}
        </h1>
        <p className="text-sm text-muted-foreground">
          {publication.supplierName} · {publication.sourceName} ·{' '}
          <Badge variant="outline">
            {STATUS_LABELS[publication.status] ?? publication.status}
          </Badge>
        </p>
      </div>

      <div role="status" aria-live="polite">
        {notice ? <StatusMessage tone="success">{notice}</StatusMessage> : null}
      </div>

      <SectionCard
        title="Publicación"
        description="Datos tal como los declaró la fuente. No se pueden editar."
      >
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          <Fact label="SKU" value={publication.sku} />
          <Fact label="Marca declarada" value={publication.brandRaw} />
          <Fact label="GTIN" value={publication.gtin} />
          <Fact
            label="Código de fabricante"
            value={publication.manufacturerCode}
          />
          <Fact label="Dirección declarada" value={publication.url} />
          <Fact
            label="Primera importación"
            value={formatDateTime(publication.firstImportedAt)}
          />
          <Fact
            label="Vista por última vez"
            value={formatDateTime(publication.lastSeenAt)}
          />
        </dl>
      </SectionCard>

      <SectionCard
        title="Motivos de revisión"
        description="Por qué esta publicación está en la cola."
      >
        <ReasonBadges reasons={detail.reasons} />
        <ul className="grid gap-1 text-sm text-muted-foreground">
          {detail.reasons.map((reason) => (
            <li key={reason.code}>{REASON_HELP[reason.code]}</li>
          ))}
        </ul>
        {detail.reports.count > 0 ? (
          <div className="grid gap-1 text-sm" data-testid="reports">
            <p className="text-xs text-muted-foreground">
              Reportes de profesionales abiertos: {detail.reports.count}. No se
              muestra quién reportó.
            </p>
            {detail.reports.comments.map((report, index) => (
              <blockquote key={index} className="border-l-2 pl-3 break-words">
                {report.comment}
                <span className="block text-xs text-muted-foreground">
                  {formatDateTime(report.createdAt)}
                </span>
              </blockquote>
            ))}
          </div>
        ) : null}
      </SectionCard>

      <SectionCard
        title="Asociación vigente"
        description="Variante canónica a la que está asociada ahora y la evidencia."
      >
        <CurrentLink detail={detail} />
      </SectionCard>

      <SectionCard
        title="Corregir asociación"
        description="Asocia la publicación a una variante con un nivel, o márcala como sin clasificar. Persiste frente al matching automático hasta que la reviertas."
      >
        <LinkCorrectionForm
          {...linkState}
          picker={{
            variants,
            status: variantStatus,
            query,
            onQueryChange: setQuery,
            onSearch: search,
          }}
          onSubmit={submitLink}
        />
        <RevertButton
          label="Revertir decisión manual de asociación"
          title="¿Revertir la decisión manual?"
          description="La asociación manual se cierra (queda en el historial) y vuelve a aplicar el matching automático."
          disabled={current?.origin !== 'MANUAL'}
          disabledHint="La asociación vigente no es una decisión manual."
          error={revertFor('LINK')?.message}
          reasonError={revertFor('LINK')?.reason}
          onConfirm={(reason) => revert('LINK', reason)}
        />
      </SectionCard>

      <SectionCard
        title="Historial de asociaciones"
        description="Nunca se borra: las comparaciones guardadas no cambian al corregir."
      >
        <LinkHistory links={detail.links} />
      </SectionCard>

      <SectionCard
        title="Normalización"
        description={`${BRAND_MATCH_LABELS[detail.normalization.brandMatch] ?? detail.normalization.brandMatch}. Lo efectivo es lo que usa la plataforma.`}
      >
        <NormalizationSummary normalization={detail.normalization} />
      </SectionCard>

      <SectionCard
        title="Corregir normalización"
        description="Corrige unidades por envase, presentación o marca, o marca motivos como resueltos."
      >
        <NormalizationCorrectionForm
          {...normState}
          openReasons={normalizationReasons}
          onSubmit={submitNormalization}
        />
        <RevertButton
          label="Revertir correcciones de normalización"
          title="¿Revertir las correcciones de normalización?"
          description="Se eliminan todas las correcciones manuales y los motivos marcados como resueltos. Vuelve la normalización automática."
          disabled={!hasOverride}
          disabledHint="No hay correcciones manuales de normalización."
          error={revertFor('NORMALIZATION')?.message}
          reasonError={revertFor('NORMALIZATION')?.reason}
          onConfirm={(reason) => revert('NORMALIZATION', reason)}
        />
      </SectionCard>

      <SectionCard
        title="Oferta"
        description="Tal como la declara la fuente: nada se supone, convierte ni suma."
      >
        <OfferSummary offer={detail.offer} />
      </SectionCard>

      <SectionCard
        title="Historial de precios"
        description="Valores anteriores de la oferta, del más reciente al más antiguo. Solo el equipo lo ve."
      >
        <PriceHistory entries={detail.priceHistory} />
      </SectionCard>

      <SectionCard
        title="Versiones originales"
        description="Contenido original inmutable, solo lectura. Se muestra como texto, nunca como HTML."
      >
        <VersionsList versions={detail.versions} />
      </SectionCard>
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words">{value ?? 'No declarado'}</dd>
    </div>
  );
}
