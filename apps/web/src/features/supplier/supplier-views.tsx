'use client';

import { useRef, type FormEvent } from 'react';
import { ConfirmButton } from '@/components/form/confirm-button';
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
import { useFocusFirstError } from '@/hooks/use-focus-first-error';
import { formatDate, formatDateTime } from '@/lib/format';
import type {
  MySupplier,
  SubscriptionSummary,
  SupplierPlatform,
  SupplierRequest,
  SupplierRequestInput,
  SupplierRole,
  SupplierRequestStatus,
} from '@/lib/api/types';

export const PLATFORM_LABELS: Record<SupplierPlatform, string> = {
  SHOPIFY: 'Shopify',
  WOOCOMMERCE: 'WooCommerce',
  OTHER: 'Otra plataforma',
  NONE: 'No tengo tienda en línea',
};

export const STATUS_LABELS: Record<SupplierRequestStatus, string> = {
  PENDING: 'En revisión',
  APPROVED: 'Aprobada',
  REJECTED: 'Rechazada',
  CANCELLED: 'Cancelada',
};

export const SUPPLIER_ROLE_LABELS: Record<SupplierRole, string> = {
  OWNER: 'Propietario',
  MANAGER: 'Gestor',
  VIEWER: 'Solo lectura',
};

// --- Request form (HU-038) -------------------------------------------------

/** The supplier request form: every field reports its own API error. */
export function SupplierRequestForm({
  pending,
  formError,
  fieldErrors,
  onSubmit,
}: {
  pending: boolean;
  formError?: string;
  fieldErrors: Record<string, string>;
  onSubmit: (values: SupplierRequestInput) => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const hasErrors = formError || Object.keys(fieldErrors).length > 0;
  useFocusFirstError(formRef, hasErrors ? { formError, fieldErrors } : null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? '');
    const message = text('message').trim();
    onSubmit({
      legalName: text('legalName'),
      rut: text('rut'),
      website: text('website'),
      contactName: text('contactName'),
      contactPhone: text('contactPhone'),
      platform: text('platform') as SupplierPlatform,
      ...(message ? { message } : {}),
    });
  }

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      noValidate
      className="grid gap-4"
    >
      <FormError>{formError}</FormError>
      <TextField
        name="legalName"
        label="Razón social"
        autoComplete="organization"
        error={fieldErrors.legalName}
      />
      <TextField
        name="rut"
        label="RUT de la empresa"
        hint="Por ejemplo 76.123.456-0."
        error={fieldErrors.rut}
      />
      <TextField
        name="website"
        type="url"
        label="Sitio web"
        hint="Debe comenzar con https://."
        error={fieldErrors.website}
      />
      <TextField
        name="contactName"
        label="Nombre de contacto"
        autoComplete="name"
        error={fieldErrors.contactName}
      />
      <TextField
        name="contactPhone"
        type="tel"
        label="Teléfono de contacto"
        autoComplete="tel"
        error={fieldErrors.contactPhone}
      />
      <SelectField
        name="platform"
        label="Plataforma de tu tienda"
        defaultValue=""
        error={fieldErrors.platform}
      >
        <option value="">Selecciona una plataforma</option>
        {(Object.keys(PLATFORM_LABELS) as SupplierPlatform[]).map((key) => (
          <option key={key} value={key}>
            {PLATFORM_LABELS[key]}
          </option>
        ))}
      </SelectField>
      <TextAreaField
        name="message"
        label="Mensaje (opcional)"
        error={fieldErrors.message}
      />
      <SubmitButton
        pending={pending}
        pendingLabel="Enviando…"
        className="w-fit"
      >
        Enviar solicitud
      </SubmitButton>
    </form>
  );
}

// --- Request status (HU-038) ------------------------------------------------

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[12rem_1fr] sm:gap-3">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-sm break-words">{value}</dd>
    </div>
  );
}

/** Read-only request with its status; a PENDING one can be cancelled. */
export function SupplierRequestStatusView({
  request,
  error,
  status,
  onCancel,
}: {
  request: SupplierRequest;
  error?: string;
  status?: string;
  onCancel: () => Promise<void>;
}) {
  return (
    <SectionCard
      title="Tu solicitud de proveedor"
      action={
        <Badge variant={request.status === 'PENDING' ? 'secondary' : 'outline'}>
          {STATUS_LABELS[request.status]}
        </Badge>
      }
      description={`Enviada el ${formatDateTime(request.createdAt)}.`}
    >
      <FormError>{error}</FormError>
      <StatusMessage tone="success">{status}</StatusMessage>
      {request.status === 'PENDING' ? (
        <p className="text-sm">
          El equipo de DentSupply está revisando tu solicitud. Hasta que sea
          aprobada, tu cuenta no tiene panel, roles ni integraciones.
        </p>
      ) : null}
      {request.status === 'REJECTED' ? (
        <p className="text-sm" data-testid="rejection-reason">
          Tu solicitud no fue aprobada. Motivo:{' '}
          <strong>{request.rejectionReason ?? 'sin motivo informado'}</strong>
        </p>
      ) : null}
      <dl className="grid gap-2">
        <Row label="Razón social" value={request.legalName} />
        <Row label="RUT de la empresa" value={request.rut} />
        <Row label="Sitio web" value={request.website} />
        <Row label="Contacto" value={request.contactName} />
        <Row label="Teléfono" value={request.contactPhone} />
        <Row label="Plataforma" value={PLATFORM_LABELS[request.platform]} />
        {request.message ? (
          <Row label="Mensaje" value={request.message} />
        ) : null}
      </dl>
      {request.status === 'PENDING' ? (
        <div>
          <ConfirmButton
            label="Cancelar solicitud"
            title="¿Cancelar la solicitud?"
            description="Podrás enviar una nueva solicitud cuando quieras."
            confirmLabel="Sí, cancelar solicitud"
            variant="outline"
            onConfirm={onCancel}
          />
        </div>
      ) : null}
    </SectionCard>
  );
}

// --- Approved supplier summary (HU-039, HU-040, HU-041) ----------------------

/** Plain-Spanish description of the subscription state. */
export function describeSubscription(
  subscription: SubscriptionSummary,
): string {
  switch (subscription.state) {
    case 'ACTIVE':
      return subscription.validUntil
        ? `Suscripción vigente hasta ${formatDate(subscription.validUntil)}.`
        : 'Suscripción vigente.';
    case 'UPCOMING':
      return subscription.startsAt
        ? `Tu suscripción comienza el ${formatDate(subscription.startsAt)}.`
        : 'Tu suscripción aún no comienza.';
    case 'EXPIRED':
      return 'Tu suscripción venció: el panel y las integraciones están suspendidos hasta que el equipo registre un nuevo período.';
    case 'NONE':
      return 'Sin suscripción vigente: el panel y las integraciones se activarán cuando el equipo registre tu suscripción.';
  }
}

export function SupplierSummaryView({ supplier }: { supplier: MySupplier }) {
  return (
    <SectionCard
      title={supplier.name}
      description={`Tu rol: ${SUPPLIER_ROLE_LABELS[supplier.role]}.`}
      action={
        <Badge
          variant={
            supplier.subscription.state === 'ACTIVE' ? 'secondary' : 'outline'
          }
        >
          {supplier.subscription.state === 'ACTIVE'
            ? 'Suscripción vigente'
            : 'Sin suscripción vigente'}
        </Badge>
      }
    >
      <p className="text-sm" data-testid="subscription-state">
        {describeSubscription(supplier.subscription)}
      </p>
      <p className="text-sm text-muted-foreground">
        El panel completo del proveedor (integraciones y miembros) llegará
        pronto. Por ahora puedes ver aquí el estado de tu proveedor.
      </p>
    </SectionCard>
  );
}
