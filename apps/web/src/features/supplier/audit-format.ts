import type { AuditEvent } from '@/lib/api/types';

/** Human wording of the actions the audit log records (HU-059). */
const ACTION_LABELS: Record<string, string> = {
  'supplier.member.role_change': 'Cambio de rol de un miembro',
  'supplier.member.remove': 'Miembro retirado',
  'supplier.member.leave': 'Miembro que salió',
  'supplier.invitation.resend': 'Invitación reenviada',
  'supplier.invitation.revoke': 'Invitación revocada',
  'supplier.invitation.accept': 'Invitación aceptada',
  'supplier.invitation.reject': 'Invitación rechazada',
  'supplier.integration.connect': 'Integración conectada',
  'supplier.integration.disconnect': 'Integración desconectada',
  'supplier.integration.sync': 'Sincronización pedida',
  'source.registered': 'Fuente registrada',
  'source.paused': 'Fuente pausada',
  'source.resumed': 'Fuente reanudada',
  'source.revoked': 'Fuente revocada',
  'source.manual_sync': 'Sincronización manual',
  'subscription.period_registered': 'Período de suscripción registrado',
  'subscription.expired': 'Suscripción vencida',
  'subscription.reactivated': 'Suscripción reactivada',
  'supplier_request.approve': 'Solicitud de proveedor aprobada',
  'supplier_request.reject': 'Solicitud de proveedor rechazada',
  'supplier_request.decide': 'Decisión sobre una solicitud',
};

/** The known label, or the raw action code (never hidden). */
export const describeAction = (action: string): string =>
  ACTION_LABELS[action] ?? action;

const RESULT_LABELS: Record<string, string> = {
  success: 'Correcto',
  failure: 'Fallido',
  denied: 'Rechazado',
};

export const describeResult = (result: string): string =>
  RESULT_LABELS[result.toLowerCase()] ?? result;

/**
 * Who did it. A supplier reads staff as one generic label; a platform admin
 * reads the person. An unknown actor is "Sistema".
 */
export function describeActor(actor: AuditEvent['actor']): string {
  if (!actor) return 'Sistema';
  if ('kind' in actor) {
    if (actor.kind === 'STAFF') return actor.label;
    if (actor.kind === 'MEMBER') return actor.name;
    return 'Sistema';
  }
  return actor.name;
}

/** Date input (AAAA-MM-DD) to the bounds the API takes. */
export const startOfDay = (date: string): string => `${date}T00:00:00.000Z`;
export const endOfDay = (date: string): string => `${date}T23:59:59.999Z`;
