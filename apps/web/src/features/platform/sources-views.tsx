'use client';

import Link from 'next/link';
import { useRef, type FormEvent } from 'react';
import {
  FormError,
  SelectField,
  StatusMessage,
  TextAreaField,
  TextField,
} from '@/components/form/fields';
import { SubmitButton } from '@/components/form/submit-button';
import { SectionCard } from '@/components/layout/section-card';
import { Badge } from '@/components/ui/badge';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useFocusFirstError } from '@/hooks/use-focus-first-error';
import type {
  PermissionBasis,
  SourceKind,
  SourceRun,
  StaffSource,
  StaffSourceDetail,
  StaffSupplier,
} from '@/lib/api/types';
import { formatDateTime } from '@/lib/format';
import {
  SOURCE_KIND_LABELS,
  SOURCE_STATUS_EXPLANATIONS,
  SOURCE_STATUS_LABELS,
  SYNC_STATUS_LABELS,
  describeErrorCode,
  describeStopReason,
} from '@/features/supplier/labels';

export const BASIS_LABELS: Record<PermissionBasis, string> = {
  WRITTEN_PERMISSION: 'Permiso escrito del proveedor',
  TERMS_AND_ROBOTS: 'Términos de uso y robots.txt',
};

const KINDS = Object.keys(SOURCE_KIND_LABELS) as SourceKind[];

export function SourcesTable({ sources }: { sources: StaffSource[] }) {
  if (sources.length === 0) {
    return (
      <p className="rounded-lg border p-6 text-sm text-muted-foreground">
        Aún no hay fuentes registradas.
      </p>
    );
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Fuente</TableHead>
          <TableHead>Proveedor</TableHead>
          <TableHead>Tipo</TableHead>
          <TableHead>Dominio</TableHead>
          <TableHead>Estado</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {sources.map((source) => (
          <TableRow key={source.id} data-testid="staff-source">
            <TableCell>
              <Link
                href={`/platform/sources/${source.id}`}
                className="font-medium underline-offset-4 hover:underline"
              >
                {source.name}
              </Link>
            </TableCell>
            <TableCell>{source.supplier.name}</TableCell>
            <TableCell>{SOURCE_KIND_LABELS[source.kind]}</TableCell>
            <TableCell>{source.domain ?? '—'}</TableCell>
            <TableCell>
              <Badge
                variant={source.status === 'ACTIVE' ? 'secondary' : 'outline'}
              >
                {SOURCE_STATUS_LABELS[source.status]}
              </Badge>
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export interface RegisterSourceValues {
  supplierId: string;
  name: string;
  kind: SourceKind;
  domain: string;
}

export function RegisterSourceForm({
  suppliers,
  pending,
  formError,
  fieldErrors,
  onSubmit,
}: {
  suppliers: StaffSupplier[];
  pending: boolean;
  formError?: string;
  fieldErrors: Record<string, string>;
  onSubmit: (values: RegisterSourceValues) => Promise<boolean>;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const hasErrors = formError || Object.keys(fieldErrors).length > 0;
  useFocusFirstError(formRef, hasErrors ? { formError, fieldErrors } : null);
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const text = (name: string) => String(data.get(name) ?? '');
    const ok = await onSubmit({
      supplierId: text('supplierId'),
      name: text('name'),
      kind: text('kind') as SourceKind,
      domain: text('domain'),
    });
    if (ok) form.reset();
  }
  return (
    <SectionCard
      title="Registrar una fuente"
      description="Una fuente pública queda pendiente de verificación: no se lee hasta que una persona registre el permiso."
    >
      <form
        ref={formRef}
        onSubmit={handleSubmit}
        noValidate
        aria-label="Registrar una fuente"
        className="grid gap-4"
      >
        <FormError>{formError}</FormError>
        <SelectField
          name="supplierId"
          label="Proveedor"
          defaultValue=""
          error={fieldErrors.supplierId}
        >
          <option value="">Selecciona un proveedor</option>
          {suppliers.map((supplier) => (
            <option key={supplier.id} value={supplier.id}>
              {supplier.name}
            </option>
          ))}
        </SelectField>
        <TextField
          name="name"
          label="Nombre de la fuente"
          error={fieldErrors.name}
        />
        <SelectField
          name="kind"
          label="Tipo de fuente"
          defaultValue="PUBLIC"
          error={fieldErrors.kind}
        >
          {KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {SOURCE_KIND_LABELS[kind]}
            </option>
          ))}
        </SelectField>
        <TextField
          name="domain"
          label="Dominio"
          placeholder="https://tienda.example.cl"
          hint="Una dirección https; se guarda solo el dominio."
          error={fieldErrors.domain}
        />
        <SubmitButton
          pending={pending}
          pendingLabel="Registrando…"
          className="w-fit"
        >
          Registrar fuente
        </SubmitButton>
      </form>
    </SectionCard>
  );
}

// --- Detail ----------------------------------------------------------------------------

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[12rem_1fr] sm:gap-3">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-sm break-words">{value}</dd>
    </div>
  );
}

export function SourceSummary({ source }: { source: StaffSourceDetail }) {
  return (
    <SectionCard
      title={source.name}
      description={`${source.supplier.name} · ${SOURCE_KIND_LABELS[source.kind]}`}
      action={
        <Badge
          variant={source.status === 'ACTIVE' ? 'secondary' : 'outline'}
          data-testid="source-status"
        >
          {SOURCE_STATUS_LABELS[source.status]}
        </Badge>
      }
    >
      <p className="text-sm">{SOURCE_STATUS_EXPLANATIONS[source.status]}</p>
      <dl className="grid gap-2">
        {source.domain ? <Row label="Dominio" value={source.domain} /> : null}
        {source.statusReason ? (
          <Row label="Motivo del estado" value={source.statusReason} />
        ) : null}
        {source.statusChangedAt ? (
          <Row
            label="Estado desde"
            value={formatDateTime(source.statusChangedAt)}
          />
        ) : null}
        <Row
          label="Credenciales"
          value={
            source.hasCredential
              ? 'Guardadas cifradas (no se muestran)'
              : 'Sin credenciales'
          }
        />
        {source.syncNotBefore ? (
          <Row
            label="No sincronizar antes de"
            value={formatDateTime(source.syncNotBefore)}
          />
        ) : null}
        {source.urlListCount !== null ? (
          <Row
            label="Lista de URLs"
            value={
              source.urlListCount === 0
                ? 'Sin lista: se usa el sitemap del sitio'
                : `${source.urlListCount} URLs`
            }
          />
        ) : null}
      </dl>
    </SectionCard>
  );
}

export function EvidenceSection({ source }: { source: StaffSourceDetail }) {
  if (source.kind !== 'PUBLIC') return null;
  return (
    <SectionCard
      title="Evidencia de permiso"
      description="Una fuente pública solo se indexa con un permiso verificado por una persona. Los términos de uso se reverifican cada 90 días."
    >
      {source.evidence.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Aún no hay evidencia registrada.
        </p>
      ) : (
        <ul className="grid gap-3">
          {source.evidence.map((item, index) => (
            <li
              key={item.id}
              className="grid gap-0.5 rounded-lg border p-3 text-sm"
              data-testid="evidence"
            >
              <span className="font-medium">
                {BASIS_LABELS[item.basis]}
                {index === 0 ? ' (vigente)' : ''}
              </span>
              <span className="break-words">{item.reference}</span>
              <span className="text-xs text-muted-foreground">
                Verificada el {formatDateTime(item.verifiedAt)}
                {item.verifiedBy ? ` por ${item.verifiedBy.name}` : ''}
              </span>
            </li>
          ))}
        </ul>
      )}
      {source.evidenceExpiresAt ? (
        <p className="text-xs text-muted-foreground">
          Debe reverificarse antes del{' '}
          {formatDateTime(source.evidenceExpiresAt)}.
        </p>
      ) : null}
    </SectionCard>
  );
}

export function ActivateForm({
  renew,
  pending,
  formError,
  fieldErrors,
  onSubmit,
}: {
  /** The source is already active: this renews the evidence. */
  renew: boolean;
  pending: boolean;
  formError?: string;
  fieldErrors: Record<string, string>;
  onSubmit: (values: {
    basis: PermissionBasis;
    reference: string;
    verifiedAt?: string;
  }) => Promise<boolean>;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const hasErrors = formError || Object.keys(fieldErrors).length > 0;
  useFocusFirstError(formRef, hasErrors ? { formError, fieldErrors } : null);
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const verifiedAt = String(data.get('verifiedAt') ?? '');
    const ok = await onSubmit({
      basis: String(data.get('basis')) as PermissionBasis,
      reference: String(data.get('reference') ?? ''),
      ...(verifiedAt ? { verifiedAt } : {}),
    });
    if (ok) form.reset();
  }
  const title = renew ? 'Renovar la evidencia' : 'Activar la fuente';
  return (
    <SectionCard
      title={title}
      description="Registra el permiso verificado: quién lo dio o dónde se comprobó. Queda con fecha y responsable."
    >
      <form
        ref={formRef}
        onSubmit={handleSubmit}
        noValidate
        aria-label={title}
        className="grid gap-4"
      >
        <FormError>{formError}</FormError>
        <SelectField
          name="basis"
          label="Base del permiso"
          defaultValue="WRITTEN_PERMISSION"
          error={fieldErrors.basis}
        >
          {(Object.keys(BASIS_LABELS) as PermissionBasis[]).map((basis) => (
            <option key={basis} value={basis}>
              {BASIS_LABELS[basis]}
            </option>
          ))}
        </SelectField>
        <TextAreaField
          name="reference"
          label="Evidencia"
          hint="Un enlace o el texto de la evidencia. Nunca una contraseña ni una clave."
          error={fieldErrors.reference}
        />
        <TextField
          name="verifiedAt"
          type="date"
          label="Fecha de verificación (opcional)"
          hint="Si la dejas vacía se usa hoy."
          error={fieldErrors.verifiedAt}
        />
        <SubmitButton
          pending={pending}
          pendingLabel="Guardando…"
          className="w-fit"
        >
          {renew ? 'Renovar evidencia' : 'Activar fuente'}
        </SubmitButton>
      </form>
    </SectionCard>
  );
}

// --- URL list ----------------------------------------------------------------------------

export function UrlListEditor({
  value,
  pending,
  formError,
  fieldErrors,
  status,
  onSubmit,
}: {
  value: string[];
  pending: boolean;
  formError?: string;
  fieldErrors: Record<string, string>;
  status?: string;
  onSubmit: (urls: string[]) => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const hasErrors = formError || Object.keys(fieldErrors).length > 0;
  useFocusFirstError(formRef, hasErrors ? { formError, fieldErrors } : null);
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = String(new FormData(event.currentTarget).get('urls') ?? '');
    onSubmit(
      text
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean),
    );
  }
  return (
    <SectionCard
      title="Lista de URLs"
      description="Una URL por línea, https y del dominio exacto de la fuente (hasta 5.000). Si hay lista, se lee en lugar del sitemap; vacía, se vuelve al sitemap."
    >
      <form
        ref={formRef}
        onSubmit={handleSubmit}
        noValidate
        aria-label="Lista de URLs"
        className="grid gap-4"
      >
        <FormError>{formError}</FormError>
        <StatusMessage tone="success">{status}</StatusMessage>
        <TextAreaField
          // A new list from the server replaces what is on screen.
          key={value.join('\n')}
          name="urls"
          label="URLs de productos"
          defaultValue={value.join('\n')}
          rows={8}
          error={fieldErrors.urls}
        />
        <SubmitButton
          pending={pending}
          pendingLabel="Guardando…"
          className="w-fit"
        >
          Guardar lista
        </SubmitButton>
      </form>
    </SectionCard>
  );
}

// --- Runs --------------------------------------------------------------------------------

function runStatus(status: string): string {
  return (
    (SYNC_STATUS_LABELS as Record<string, string>)[status] ??
    (status === 'RUNNING' ? 'En curso' : status)
  );
}

function runDuration(ms: number | null): string {
  if (ms === null) return '—';
  return ms < 1000 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`;
}

/** Run history: status, duration, attempts, counts and error codes. Never credentials or content. */
export function RunsTable({ runs }: { runs: SourceRun[] }) {
  return (
    <SectionCard title="Ejecuciones recientes">
      {runs.length === 0 ? (
        <p className="text-sm text-muted-foreground">Aún no hay ejecuciones.</p>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Inicio</TableHead>
              <TableHead>Estado</TableHead>
              <TableHead>Duración</TableHead>
              <TableHead>Intentos</TableHead>
              <TableHead>Conteos</TableHead>
              <TableHead>Detalle</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {runs.map((run) => (
              <TableRow key={run.id} data-testid="run-row">
                <TableCell>{formatDateTime(run.startedAt)}</TableCell>
                <TableCell>{runStatus(run.status)}</TableCell>
                <TableCell>{runDuration(run.durationMs)}</TableCell>
                <TableCell>{run.attempt}</TableCell>
                <TableCell>
                  {run.created} nuevas · {run.updated} actualizadas ·{' '}
                  {run.unchanged} sin cambios · {run.invalid} inválidas ·{' '}
                  {run.errors} errores
                </TableCell>
                <TableCell className="grid gap-1">
                  {run.stopReason ? (
                    <span>{describeStopReason(run.stopReason)}</span>
                  ) : null}
                  {run.errorCode ? (
                    <span>{describeErrorCode(run.errorCode)}</span>
                  ) : null}
                  {Object.keys(run.errorCodes ?? {}).length > 0 ? (
                    <span data-testid="run-error-codes">
                      Códigos:{' '}
                      {Object.entries(run.errorCodes)
                        .map(([code, count]) => `${code} (${count})`)
                        .join(', ')}
                    </span>
                  ) : null}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </SectionCard>
  );
}
