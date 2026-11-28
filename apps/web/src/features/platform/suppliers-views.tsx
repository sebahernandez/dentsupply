'use client';

import Link from 'next/link';
import { useRef, type FormEvent } from 'react';
import { FormError, StatusMessage, TextField } from '@/components/form/fields';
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
  ShopifyAppStatus,
  StaffSource,
  StaffSupplier,
  SubscriptionPeriod,
  SubscriptionSummary,
} from '@/lib/api/types';
import { formatSantiago } from '@/lib/format';
import {
  SOURCE_KIND_LABELS,
  SOURCE_STATUS_LABELS,
  SUBSCRIPTION_STATE_LABELS,
} from '@/features/supplier/labels';

export const SUPPLIER_KIND_LABELS = {
  ASSOCIATE: 'Asociado',
  EXTERNAL: 'Externo',
} as const;

export function SuppliersTable({ suppliers }: { suppliers: StaffSupplier[] }) {
  if (suppliers.length === 0) {
    return (
      <p className="rounded-lg border p-6 text-sm text-muted-foreground">
        Aún no hay proveedores.
      </p>
    );
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Proveedor</TableHead>
          <TableHead>RUT</TableHead>
          <TableHead>Tipo</TableHead>
          <TableHead>Suscripción</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {suppliers.map((supplier) => (
          <TableRow key={supplier.id} data-testid="staff-supplier">
            <TableCell>
              <Link
                href={`/platform/suppliers/${supplier.id}`}
                className="font-medium underline-offset-4 hover:underline"
              >
                {supplier.name}
              </Link>
            </TableCell>
            <TableCell>{supplier.rut ?? '—'}</TableCell>
            <TableCell>{SUPPLIER_KIND_LABELS[supplier.kind]}</TableCell>
            <TableCell>
              <SubscriptionStateBadge subscription={supplier.subscription} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function SubscriptionStateBadge({
  subscription,
}: {
  subscription: SubscriptionSummary;
}) {
  return (
    <Badge variant={subscription.state === 'ACTIVE' ? 'secondary' : 'outline'}>
      {SUBSCRIPTION_STATE_LABELS[subscription.state]}
    </Badge>
  );
}

// --- Subscription periods (HU-040) -----------------------------------------------

export function PeriodsTable({ periods }: { periods: SubscriptionPeriod[] }) {
  if (periods.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        Aún no hay períodos registrados.
      </p>
    );
  }
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Inicio</TableHead>
          <TableHead>Término</TableHead>
          <TableHead>Referencia del pago</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {periods.map((period) => (
          <TableRow key={period.id} data-testid="period-row">
            <TableCell>{formatSantiago(period.startsAt)}</TableCell>
            <TableCell>{formatSantiago(period.endsAt)}</TableCell>
            <TableCell>{period.paymentReference}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export interface PeriodValues {
  startsAt: string;
  endsAt: string;
  paymentReference: string;
}

export function PeriodForm({
  pending,
  formError,
  fieldErrors,
  status,
  onSubmit,
}: {
  pending: boolean;
  formError?: string;
  fieldErrors: Record<string, string>;
  status?: string;
  onSubmit: (values: PeriodValues) => Promise<boolean>;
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
      startsAt: text('startsAt'),
      endsAt: text('endsAt'),
      paymentReference: text('paymentReference'),
    });
    if (ok) form.reset();
  }
  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      noValidate
      aria-label="Registrar período de suscripción"
      className="grid gap-4"
    >
      <FormError>{formError}</FormError>
      <StatusMessage tone="success">{status}</StatusMessage>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          name="startsAt"
          type="date"
          label="Inicio"
          hint="Hora de Santiago, desde las 00:00."
          error={fieldErrors.startsAt}
        />
        <TextField
          name="endsAt"
          type="date"
          label="Término"
          hint="Hora de Santiago, hasta las 00:00 de ese día."
          error={fieldErrors.endsAt}
        />
      </div>
      <TextField
        name="paymentReference"
        label="Referencia del pago"
        autoComplete="off"
        error={fieldErrors.paymentReference}
      />
      <SubmitButton
        pending={pending}
        pendingLabel="Registrando…"
        className="w-fit"
      >
        Registrar período
      </SubmitButton>
    </form>
  );
}

// --- Shopify app (HU-031) ---------------------------------------------------------------

/**
 * The custom Shopify app of a supplier. The secret is write-only: the form
 * never shows it, and the status only says whether the app is configured.
 */
export function ShopifyAppSection({
  status,
  pending,
  formError,
  fieldErrors,
  saved,
  onSubmit,
}: {
  status: ShopifyAppStatus['app'];
  pending: boolean;
  formError?: string;
  fieldErrors: Record<string, string>;
  saved?: string;
  onSubmit: (values: {
    clientId: string;
    clientSecret: string;
  }) => Promise<boolean>;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const hasErrors = formError || Object.keys(fieldErrors).length > 0;
  useFocusFirstError(formRef, hasErrors ? { formError, fieldErrors } : null);
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    // The secret leaves the form as soon as it is sent, whatever the outcome.
    const values = {
      clientId: String(data.get('clientId') ?? ''),
      clientSecret: String(data.get('clientSecret') ?? ''),
    };
    const ok = await onSubmit(values);
    if (ok) form.reset();
  }
  return (
    <SectionCard
      title="Aplicación de Shopify"
      description="En el piloto cada proveedor usa su propia aplicación personalizada. El client secret se guarda cifrado y nunca se vuelve a mostrar."
      action={
        <Badge variant={status.configured ? 'secondary' : 'outline'}>
          {status.configured ? 'Configurada' : 'Sin configurar'}
        </Badge>
      }
    >
      {status.configured ? (
        <p className="text-sm" data-testid="shopify-app-status">
          Client ID registrado: <strong>{status.clientId}</strong>. El secreto
          está guardado y no se puede ver; para cambiarlo, registra uno nuevo.
        </p>
      ) : null}
      <form
        ref={formRef}
        onSubmit={handleSubmit}
        noValidate
        aria-label="Registrar aplicación de Shopify"
        className="grid gap-4"
      >
        <FormError>{formError}</FormError>
        <StatusMessage tone="success">{saved}</StatusMessage>
        <TextField
          name="clientId"
          label="Client ID"
          autoComplete="off"
          error={fieldErrors.clientId}
        />
        <TextField
          name="clientSecret"
          type="password"
          label="Client secret"
          autoComplete="new-password"
          hint="Solo escritura."
          error={fieldErrors.clientSecret}
        />
        <SubmitButton
          pending={pending}
          pendingLabel="Guardando…"
          className="w-fit"
        >
          {status.configured
            ? 'Reemplazar credenciales'
            : 'Guardar credenciales'}
        </SubmitButton>
      </form>
    </SectionCard>
  );
}

export function SupplierSourcesList({ sources }: { sources: StaffSource[] }) {
  return (
    <SectionCard title="Fuentes del proveedor">
      {sources.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Sin fuentes registradas.
        </p>
      ) : (
        <ul className="grid gap-1 text-sm">
          {sources.map((source) => (
            <li key={source.id}>
              <Link
                href={`/platform/sources/${source.id}`}
                className="underline underline-offset-4"
              >
                {source.name}
              </Link>{' '}
              · {SOURCE_KIND_LABELS[source.kind]} ·{' '}
              {SOURCE_STATUS_LABELS[source.status]}
            </li>
          ))}
        </ul>
      )}
    </SectionCard>
  );
}
