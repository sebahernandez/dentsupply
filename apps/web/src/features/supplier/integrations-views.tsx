'use client';

import { useRef, type FormEvent } from 'react';
import { ConfirmButton } from '@/components/form/confirm-button';
import { FormError, StatusMessage, TextField } from '@/components/form/fields';
import { SubmitButton } from '@/components/form/submit-button';
import { SectionCard } from '@/components/layout/section-card';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { useFocusFirstError } from '@/hooks/use-focus-first-error';
import type { SourceStatus, SupplierSource } from '@/lib/api/types';
import { formatDateTime } from '@/lib/format';
import {
  CONNECTION_FALLBACK,
  REVOCATION_INSTRUCTIONS,
  SHOPIFY_FAILURE_MESSAGES,
  SOURCE_KIND_LABELS,
  SOURCE_STATUS_EXPLANATIONS,
  SOURCE_STATUS_LABELS,
  WOOCOMMERCE_FAILURE_MESSAGES,
  describeLastSync,
} from './labels';

// --- Result of a connection (query params of the callback redirect) ----------

export type ConnectionOutcome =
  | { kind: 'SHOPIFY' | 'WOOCOMMERCE'; connected: true }
  | { kind: 'SHOPIFY' | 'WOOCOMMERCE'; connected: false; message: string };

/**
 * Reads `?shopify=connected|error&code=` / `?woocommerce=...` (HU-031,
 * HU-032). Only the code is used: its copy lives here, never in the URL.
 */
export function connectionOutcome(
  params: URLSearchParams,
): ConnectionOutcome | null {
  for (const [param, kind, messages] of [
    ['shopify', 'SHOPIFY', SHOPIFY_FAILURE_MESSAGES],
    ['woocommerce', 'WOOCOMMERCE', WOOCOMMERCE_FAILURE_MESSAGES],
  ] as const) {
    const value = params.get(param);
    if (value === 'connected') return { kind, connected: true };
    if (value === 'error') {
      const code = params.get('code') ?? '';
      return {
        kind,
        connected: false,
        message: messages[code] ?? CONNECTION_FALLBACK,
      };
    }
  }
  return null;
}

export function ConnectionBanner({
  outcome,
}: {
  outcome: ConnectionOutcome | null;
}) {
  if (!outcome) return null;
  const name = SOURCE_KIND_LABELS[outcome.kind];
  if (outcome.connected) {
    return (
      <StatusMessage tone="success">
        {name} conectada. Estamos leyendo tu catálogo: las ofertas aparecerán
        cuando termine la primera sincronización.
      </StatusMessage>
    );
  }
  return (
    <div data-testid="connection-error">
      <FormError>{`No pudimos conectar ${name}. ${outcome.message}`}</FormError>
    </div>
  );
}

// --- Sources ------------------------------------------------------------------

const STATUS_VARIANT: Record<
  SourceStatus,
  'secondary' | 'outline' | 'destructive'
> = {
  ACTIVE: 'secondary',
  PENDING_VERIFICATION: 'outline',
  PAUSED: 'outline',
  SUSPENDED: 'outline',
  REVOKED: 'destructive',
};

export function SourceCard({
  source,
  canDisconnect,
  onDisconnect,
}: {
  source: SupplierSource;
  canDisconnect: boolean;
  onDisconnect: () => Promise<void>;
}) {
  const lines = describeLastSync(source.lastSync, formatDateTime);
  return (
    <li
      className="grid gap-2 rounded-lg border p-4"
      data-testid="source"
      data-status={source.status}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-0.5">
          <span className="font-medium">{source.name}</span>
          <span className="text-xs text-muted-foreground">
            {SOURCE_KIND_LABELS[source.kind]}
            {source.domain ? ` · ${source.domain}` : ''}
          </span>
        </div>
        <Badge variant={STATUS_VARIANT[source.status]}>
          {SOURCE_STATUS_LABELS[source.status]}
        </Badge>
      </div>
      <p className="text-sm">{SOURCE_STATUS_EXPLANATIONS[source.status]}</p>
      {source.status !== 'REVOKED'
        ? lines.map((line) => (
            <p key={line} className="text-sm text-muted-foreground">
              {line}
            </p>
          ))
        : null}
      {canDisconnect &&
      source.isPrivateIntegration &&
      source.status !== 'REVOKED' ? (
        <div>
          <ConfirmButton
            label="Desconectar"
            ariaLabel={`Desconectar ${source.name}`}
            title={`¿Desconectar ${source.name}?`}
            description={`Eliminaremos las credenciales de inmediato y tus ofertas de esta fuente dejarán de estar vigentes. ${REVOCATION_INSTRUCTIONS[source.kind]}`}
            confirmLabel="Sí, desconectar"
            onConfirm={onDisconnect}
          />
        </div>
      ) : null}
    </li>
  );
}

export function SourceList({
  sources,
  canDisconnect,
  onDisconnect,
}: {
  sources: SupplierSource[];
  canDisconnect: boolean;
  onDisconnect: (sourceId: string) => Promise<void>;
}) {
  if (sources.length === 0) {
    return (
      <p className="rounded-lg border p-4 text-sm text-muted-foreground">
        No hay integraciones conectadas.
      </p>
    );
  }
  return (
    <ul className="grid gap-3">
      {sources.map((source) => (
        <SourceCard
          key={source.id}
          source={source}
          canDisconnect={canDisconnect}
          onDisconnect={() => onDisconnect(source.id)}
        />
      ))}
    </ul>
  );
}

/** What to do in the store after a disconnection (HU-041). */
export function DisconnectedNotice({ instructions }: { instructions: string }) {
  return (
    <Alert data-testid="disconnected-notice" role="status">
      <AlertDescription className="grid gap-1">
        <span className="font-medium">
          Integración desconectada: eliminamos sus credenciales.
        </span>
        <span>{instructions}</span>
      </AlertDescription>
    </Alert>
  );
}

// --- Connect forms --------------------------------------------------------------

function ConnectForm({
  title,
  description,
  fieldName,
  fieldLabel,
  placeholder,
  hint,
  submitLabel,
  pending,
  formError,
  fieldErrors,
  onSubmit,
}: {
  title: string;
  description: string;
  fieldName: string;
  fieldLabel: string;
  placeholder: string;
  hint: string;
  submitLabel: string;
  pending: boolean;
  formError?: string;
  fieldErrors: Record<string, string>;
  onSubmit: (value: string) => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const hasErrors = formError || Object.keys(fieldErrors).length > 0;
  useFocusFirstError(formRef, hasErrors ? { formError, fieldErrors } : null);
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit(String(new FormData(event.currentTarget).get(fieldName) ?? ''));
  }
  return (
    <SectionCard title={title} description={description}>
      <form
        ref={formRef}
        onSubmit={handleSubmit}
        noValidate
        aria-label={title}
        className="grid gap-4"
      >
        <FormError>{formError}</FormError>
        <TextField
          name={fieldName}
          label={fieldLabel}
          placeholder={placeholder}
          hint={hint}
          error={fieldErrors[fieldName]}
          autoComplete="off"
        />
        <SubmitButton
          pending={pending}
          pendingLabel="Conectando…"
          className="w-fit"
        >
          {submitLabel}
        </SubmitButton>
      </form>
    </SectionCard>
  );
}

type ConnectState = {
  pending: boolean;
  formError?: string;
  fieldErrors: Record<string, string>;
};

export function ConnectShopifyForm({
  state,
  onSubmit,
}: {
  state: ConnectState;
  onSubmit: (shop: string) => void;
}) {
  return (
    <ConnectForm
      title="Conectar Shopify"
      description="DentSupply pide solo permisos de lectura (productos e inventario) y nunca modifica tu tienda."
      fieldName="shop"
      fieldLabel="Dominio de tu tienda Shopify"
      placeholder="mitienda.myshopify.com"
      hint="Termina en .myshopify.com. Te llevaremos a Shopify para que autorices el acceso."
      submitLabel="Conectar Shopify"
      {...state}
      onSubmit={onSubmit}
    />
  );
}

export function ConnectWooCommerceForm({
  state,
  onSubmit,
}: {
  state: ConnectState;
  onSubmit: (storeUrl: string) => void;
}) {
  return (
    <ConnectForm
      title="Conectar WooCommerce"
      description="Solo lectura: DentSupply pide claves con permiso de lectura y nunca modifica tu tienda. Si tus claves tienen permisos de escritura, las rechazamos."
      fieldName="storeUrl"
      fieldLabel="Dirección de tu tienda WooCommerce"
      placeholder="https://mitienda.cl"
      hint="Debe comenzar con https://. Te llevaremos a tu tienda para que autorices el acceso."
      submitLabel="Conectar WooCommerce"
      {...state}
      onSubmit={onSubmit}
    />
  );
}
