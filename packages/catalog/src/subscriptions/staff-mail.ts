import type { SubscriptionMailMessage } from './subscription-mail.js';

/** Events that notify the staff (HU-036). */
export type StaffNotificationReason =
  | 'RETRIES_EXHAUSTED'
  | 'ROBOTS_DISALLOWED'
  | 'SOURCE_BLOCKED'
  | 'ACCESS_BLOCKED'
  | 'SOURCE_REVOKED'
  | 'SYNC_FAILED';

export const STAFF_NOTIFICATION_REASONS: Record<
  StaffNotificationReason,
  string
> = {
  RETRIES_EXHAUSTED:
    'La sincronización agotó sus 5 intentos y quedó fallida; ninguna publicación se marcó como desaparecida.',
  ROBOTS_DISALLOWED:
    'El robots.txt del sitio ya no permite las rutas de productos: la sincronización no se ejecutó y la fuente quedó en pausa.',
  SOURCE_BLOCKED:
    'El sitio retiró o bloqueó el acceso: la fuente pública quedó en pausa hasta que el equipo la revise.',
  ACCESS_BLOCKED:
    'Las dos últimas ejecuciones se detuvieron porque el sitio respondió con un control de acceso (401, 403, 429 o un desafío anti-bot): la fuente pública quedó en pausa hasta que el equipo la revise. No se intenta resolver ni evadir el control.',
  SOURCE_REVOKED:
    'La fuente quedó revocada: se retiraron las credenciales o el permiso, o la tienda ya no existe.',
  SYNC_FAILED:
    'La sincronización falló con un error permanente que no se reintenta.',
};

const escapeHtml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/**
 * Email to the PLATFORM_ADMIN users (HU-036). Spanish copy with the source,
 * the reason and the reference code. It never carries a secret, a credential,
 * a URL with a token or the content of an error.
 */
export function staffNotificationMail(input: {
  sourceName: string;
  supplierName: string;
  reason: StaffNotificationReason;
  referenceCode: string;
}): Omit<SubscriptionMailMessage, 'to'> {
  const paragraphs = [
    `Fuente: "${input.sourceName}" (proveedor "${input.supplierName}").`,
    STAFF_NOTIFICATION_REASONS[input.reason],
    `Código de referencia: ${input.referenceCode}`,
  ];
  return {
    subject: `DentSupply: la fuente "${input.sourceName}" necesita atención (${input.referenceCode})`,
    text: [...paragraphs, 'Equipo DentSupply'].join('\n\n'),
    html: [
      ...paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`),
      '<p>Equipo DentSupply</p>',
    ].join('\n'),
  };
}
