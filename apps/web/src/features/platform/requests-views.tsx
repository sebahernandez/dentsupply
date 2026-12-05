'use client';

import { ReasonForm } from '@/components/form/reason-form';
import { SectionCard } from '@/components/layout/section-card';
import { Badge } from '@/components/ui/badge';
import type { StaffSupplierRequest } from '@/lib/api/types';
import { formatDateTime } from '@/lib/format';
import {
  PLATFORM_LABELS,
  STATUS_LABELS,
} from '@/features/supplier/supplier-views';

/** Who closed the request and when (HU-057); a cancelled one is the requester's. */
export function describeDecision(
  request: Pick<StaffSupplierRequest, 'status' | 'decidedAt' | 'decidedBy'>,
): string {
  const at = request.decidedAt
    ? ` el ${formatDateTime(request.decidedAt)}`
    : '';
  if (request.status === 'CANCELLED') {
    return `Cancelada por quien la envió${at}.`;
  }
  const verb = request.status === 'APPROVED' ? 'Aprobada' : 'Rechazada';
  const who = request.decidedBy
    ? ` por ${request.decidedBy.name}`
    : ' por una cuenta que ya no existe';
  return `${verb}${who}${at}.`;
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-0.5 sm:grid-cols-[12rem_1fr] sm:gap-3">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-sm break-words">{value}</dd>
    </div>
  );
}

/** One request with every data the requester sent, and the decision forms. */
export function StaffRequestCard({
  request,
  onApprove,
  onReject,
  onDone,
}: {
  request: StaffSupplierRequest;
  onApprove: (note: string) => Promise<unknown>;
  onReject: (reason: string) => Promise<unknown>;
  onDone: () => void;
}) {
  const pending = request.status === 'PENDING';
  return (
    <li data-testid="staff-request" data-status={request.status}>
      <SectionCard
        title={request.legalName}
        description={`Enviada el ${formatDateTime(request.createdAt)} por ${request.requester.name} (${request.requester.email}).`}
        action={
          <Badge variant={pending ? 'secondary' : 'outline'}>
            {STATUS_LABELS[request.status]}
          </Badge>
        }
      >
        <dl className="grid gap-2">
          <Row label="RUT de la empresa" value={request.rut} />
          <Row label="Sitio web" value={request.website} />
          <Row label="Contacto" value={request.contactName} />
          <Row label="Teléfono" value={request.contactPhone} />
          <Row label="Plataforma" value={PLATFORM_LABELS[request.platform]} />
          {request.message ? (
            <Row label="Mensaje" value={request.message} />
          ) : null}
          {request.status !== 'PENDING' ? (
            <Row label="Decisión" value={describeDecision(request)} />
          ) : null}
          {request.decisionNote ? (
            <Row label="Nota interna" value={request.decisionNote} />
          ) : null}
          {request.rejectionReason ? (
            <Row label="Motivo del rechazo" value={request.rejectionReason} />
          ) : null}
        </dl>
        {pending ? (
          <div className="grid gap-6 border-t pt-4 md:grid-cols-2">
            <ReasonForm
              ariaLabel={`Aprobar solicitud de ${request.legalName}`}
              label="Nota interna (opcional)"
              hint="Solo la ve el equipo de DentSupply. Aprobar no activa ninguna suscripción."
              submitLabel="Aprobar solicitud"
              action={onApprove}
              onDone={onDone}
            />
            <ReasonForm
              ariaLabel={`Rechazar solicitud de ${request.legalName}`}
              label="Motivo del rechazo"
              hint="Obligatorio. Se envía al solicitante por correo."
              submitLabel="Rechazar solicitud"
              variant="destructive"
              action={onReject}
              onDone={onDone}
            />
          </div>
        ) : null}
      </SectionCard>
    </li>
  );
}
