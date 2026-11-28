'use client';

import Link from 'next/link';
import { ConfirmButton } from '@/components/form/confirm-button';
import { FormError } from '@/components/form/fields';
import { SectionCard } from '@/components/layout/section-card';
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import type {
  SubscriptionPeriod,
  SubscriptionSummary,
  SupplierOverview,
  SupplierRole,
} from '@/lib/api/types';
import { formatDateTime } from '@/lib/format';
import { SOURCE_KIND_LABELS, SOURCE_STATUS_LABELS } from './labels';
import { abilitiesOf, isSubscriptionActive } from './permissions';
import { PLATFORM_LABELS, describeSubscription } from './supplier-views';

/** Badge with the subscription state (never anything about payment). */
export function SubscriptionBadge({
  subscription,
}: {
  subscription: SubscriptionSummary;
}) {
  return (
    <Badge
      variant={isSubscriptionActive(subscription) ? 'secondary' : 'outline'}
    >
      {isSubscriptionActive(subscription)
        ? 'Suscripción vigente'
        : 'Sin suscripción vigente'}
    </Badge>
  );
}

/**
 * Shown instead of a panel section while the subscription is not in force
 * (HU-040): only the status, and what remains possible.
 */
export function SubscriptionRequiredNotice({
  subscription,
  role,
}: {
  subscription: SubscriptionSummary;
  role: SupplierRole;
}) {
  const abilities = abilitiesOf(role);
  return (
    <SectionCard
      title="Suscripción"
      action={<SubscriptionBadge subscription={subscription} />}
    >
      <p className="text-sm" data-testid="subscription-state">
        {describeSubscription(subscription)}
      </p>
      <p className="text-sm text-muted-foreground">
        Mientras no tengas una suscripción vigente solo puedes ver su estado: no
        se pueden conectar ni sincronizar integraciones.
      </p>
      {abilities.disconnectIntegrations ? (
        <p className="text-sm">
          Sí puedes{' '}
          <Link
            href="/supplier/integrations"
            className="underline underline-offset-4"
          >
            desconectar tus integraciones
          </Link>{' '}
          para eliminar sus credenciales.
        </p>
      ) : null}
    </SectionCard>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[12rem_1fr] sm:gap-3">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-sm break-words">{value}</dd>
    </div>
  );
}

/** Summary of an approved supplier with a subscription in force. */
export function OverviewView({
  overview,
  leaveError,
  onLeave,
}: {
  overview: SupplierOverview;
  leaveError?: string;
  onLeave: () => Promise<void>;
}) {
  const { supplier, sources, members } = overview;
  return (
    <div className="grid gap-6">
      <SectionCard
        title="Datos de la empresa"
        action={<SubscriptionBadge subscription={overview.subscription} />}
      >
        <p className="text-sm" data-testid="subscription-state">
          {describeSubscription(overview.subscription)}
        </p>
        <dl className="grid gap-2">
          <Row label="Razón social" value={supplier.name} />
          {supplier.rut ? <Row label="RUT" value={supplier.rut} /> : null}
          {supplier.website ? (
            <Row label="Sitio web" value={supplier.website} />
          ) : null}
          {supplier.platform ? (
            <Row
              label="Plataforma"
              value={PLATFORM_LABELS[supplier.platform]}
            />
          ) : null}
        </dl>
      </SectionCard>
      <SectionCard
        title="Integraciones"
        description={
          sources.length === 0
            ? 'Aún no hay fuentes conectadas.'
            : `${sources.length} ${sources.length === 1 ? 'fuente' : 'fuentes'}.`
        }
        action={
          <Link
            href="/supplier/integrations"
            className={buttonVariants({ variant: 'outline', size: 'sm' })}
          >
            Ver integraciones
          </Link>
        }
      >
        {sources.length > 0 ? (
          <ul className="grid gap-1 text-sm">
            {sources.map((source) => (
              <li key={source.id}>
                {source.name} · {SOURCE_KIND_LABELS[source.kind]} ·{' '}
                {SOURCE_STATUS_LABELS[source.status]}
              </li>
            ))}
          </ul>
        ) : null}
      </SectionCard>
      {members ? (
        <SectionCard
          title="Miembros"
          description={`${members.length} ${members.length === 1 ? 'persona' : 'personas'} con acceso.`}
          action={
            <Link
              href="/supplier/members"
              className={buttonVariants({ variant: 'outline', size: 'sm' })}
            >
              Gestionar miembros
            </Link>
          }
        />
      ) : null}
      <SectionCard title="Tu acceso">
        <FormError>{leaveError}</FormError>
        <div>
          <ConfirmButton
            label="Salir del proveedor"
            title="¿Salir del proveedor?"
            description="Perderás el acceso al panel. Para volver necesitarás una nueva invitación."
            confirmLabel="Sí, salir"
            variant="outline"
            onConfirm={onLeave}
          />
        </div>
      </SectionCard>
    </div>
  );
}

/** Subscription status, periods (OWNER) and the reminder policy (HU-040). */
export function SubscriptionView({
  subscription,
  periods,
}: {
  subscription: SubscriptionSummary;
  periods: SubscriptionPeriod[] | null;
}) {
  return (
    <div className="grid gap-6">
      <SectionCard
        title="Estado de la suscripción"
        action={<SubscriptionBadge subscription={subscription} />}
      >
        <p className="text-sm" data-testid="subscription-state">
          {describeSubscription(subscription)}
        </p>
        <p className="text-sm text-muted-foreground" data-testid="reminders">
          Avisamos por correo a los propietarios 14 y 3 días antes del término
          de la suscripción. Los períodos los registra el equipo de DentSupply.
        </p>
      </SectionCard>
      {periods ? (
        <SectionCard title="Períodos registrados">
          {periods.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Aún no hay períodos registrados.
            </p>
          ) : (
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
                  <TableRow key={period.id}>
                    <TableCell>{formatDateTime(period.startsAt)}</TableCell>
                    <TableCell>{formatDateTime(period.endsAt)}</TableCell>
                    <TableCell>{period.paymentReference}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </SectionCard>
      ) : null}
    </div>
  );
}
