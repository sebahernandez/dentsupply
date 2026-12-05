'use client';

import Link from 'next/link';
import { ConfirmButton } from '@/components/form/confirm-button';
import { FormError, StatusMessage } from '@/components/form/fields';
import { SectionCard } from '@/components/layout/section-card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { IntegrationDetail } from '@/lib/api/types';
import { formatDateTime } from '@/lib/format';
import { HealthBadge } from './integrations-views';
import {
  HEALTH_EXPLANATIONS,
  canReconnect,
  canSyncNow,
} from './integration-health';
import {
  REVOCATION_INSTRUCTIONS,
  SOURCE_KIND_LABELS,
  SOURCE_STATUS_LABELS,
} from './labels';
import type { PanelAbilities } from './permissions';

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[14rem_1fr] sm:gap-3">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-sm break-words">{value}</dd>
    </div>
  );
}

const when = (iso: string | null, empty: string): string =>
  iso ? formatDateTime(iso) : empty;

/**
 * Health and connection details of one private integration (HU-054). Shows
 * scope names and the date the credentials were saved, never the credentials.
 */
export function IntegrationDetailView({
  integration,
  abilities,
  pending,
  notice,
  error,
  onReconnect,
  onSync,
  onDisconnect,
}: {
  integration: IntegrationDetail;
  abilities: PanelAbilities;
  /** Which action is running, to disable the buttons. */
  pending: 'reconnect' | 'sync' | null;
  notice?: string;
  error?: string;
  onReconnect: () => void;
  onSync: () => void;
  onDisconnect: () => Promise<void>;
}) {
  const showReconnect =
    abilities.reconnectIntegrations && canReconnect(integration);
  const showSync = abilities.syncIntegrations && canSyncNow(integration);
  const showDisconnect =
    abilities.disconnectIntegrations && integration.status !== 'REVOKED';
  const readOnly =
    !abilities.reconnectIntegrations &&
    !abilities.syncIntegrations &&
    !abilities.disconnectIntegrations;
  return (
    <div className="grid gap-6">
      <Link
        href="/supplier/integrations"
        className="w-fit text-sm text-muted-foreground underline underline-offset-4"
      >
        Volver a integraciones
      </Link>
      <SectionCard
        title={integration.name}
        description={`${SOURCE_KIND_LABELS[integration.platform]}${
          integration.shopDomain ? ` · ${integration.shopDomain}` : ''
        }`}
        action={
          <div className="flex flex-wrap items-center gap-1.5">
            <HealthBadge health={integration.health} />
            <Badge variant="outline">
              {SOURCE_STATUS_LABELS[integration.status]}
            </Badge>
          </div>
        }
      >
        <p className="text-sm" data-testid="health-explanation">
          {HEALTH_EXPLANATIONS[integration.health]}
        </p>
        <dl className="grid gap-2" data-testid="integration-details">
          <Row
            label="Plataforma"
            value={SOURCE_KIND_LABELS[integration.platform]}
          />
          <Row
            label="Dominio de la tienda"
            value={integration.shopDomain ?? '—'}
          />
          <Row
            label="Permisos otorgados"
            value={
              integration.grantedScopes.length > 0
                ? integration.grantedScopes.join(', ')
                : 'Sin permisos registrados'
            }
          />
          <Row
            label="Última sincronización exitosa"
            value={when(integration.lastSuccessfulSyncAt, 'Aún no hay una')}
          />
          <Row
            label="Último intento"
            value={when(integration.lastAttemptAt, 'Aún no hay intentos')}
          />
          <Row
            label="Próxima sincronización programada"
            value={when(integration.nextScheduledSyncAt, 'Sin programar')}
          />
          {integration.platform === 'SHOPIFY' ? (
            <Row
              label="Último webhook recibido"
              value={when(integration.lastWebhookAt, 'Aún no se recibe uno')}
            />
          ) : null}
          <Row
            label="Credenciales guardadas el"
            value={when(integration.credentialsSavedAt, 'Sin credenciales')}
          />
        </dl>
        <p className="text-xs text-muted-foreground">
          Por seguridad nunca mostramos claves ni tokens, ni parte de ellos:
          solo la fecha en que se guardaron.
        </p>
      </SectionCard>
      <SectionCard title="Acciones">
        <FormError>{error}</FormError>
        <StatusMessage tone="success">{notice}</StatusMessage>
        <div className="flex flex-wrap gap-2">
          {showReconnect ? (
            <Button disabled={pending !== null} onClick={onReconnect}>
              {pending === 'reconnect' ? 'Abriendo la tienda…' : 'Reconectar'}
            </Button>
          ) : null}
          {showSync ? (
            <Button
              variant="outline"
              disabled={pending !== null}
              onClick={onSync}
            >
              {pending === 'sync' ? 'Pidiendo…' : 'Sincronizar ahora'}
            </Button>
          ) : null}
          {showDisconnect ? (
            <ConfirmButton
              label="Desconectar"
              ariaLabel={`Desconectar ${integration.name}`}
              title={`¿Desconectar ${integration.name}?`}
              description={`Eliminaremos las credenciales de inmediato y tus ofertas de esta fuente dejarán de estar vigentes. ${REVOCATION_INSTRUCTIONS[integration.platform]}`}
              confirmLabel="Sí, desconectar"
              onConfirm={onDisconnect}
            />
          ) : null}
        </div>
        {readOnly ? (
          <p className="text-sm text-muted-foreground" data-testid="read-only">
            Tu rol permite consultar la integración, pero no reconectarla,
            sincronizarla ni desconectarla.
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">
            Se puede pedir una sincronización manual por hora. «Reconectar» está
            disponible cuando la integración requiere reconexión y repite la
            autorización en tu tienda.
          </p>
        )}
      </SectionCard>
    </div>
  );
}
