import type { SourceKind } from '../domain/types.js';
import type { SubscriptionMailMessage } from './subscription-mail.js';

const escapeHtml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const PLATFORM_NAME: Partial<Record<SourceKind, string>> = {
  SHOPIFY: 'Shopify',
  WOOCOMMERCE: 'WooCommerce',
};

/**
 * Email to the OWNERs of a supplier when the store stopped accepting the
 * integration (HU-032): the credentials were rejected, so the connection was
 * revoked and its offers are no longer current. Spanish copy; it carries no
 * secret, key or URL with a token: only the names and what to do.
 */
export function integrationRevokedMail(input: {
  supplierName: string;
  sourceName: string;
  kind: SourceKind;
}): Omit<SubscriptionMailMessage, 'to'> {
  const platform = PLATFORM_NAME[input.kind] ?? 'tu tienda';
  const paragraphs = [
    `La conexión "${input.sourceName}" de "${input.supplierName}" con ${platform} dejó de funcionar: la tienda rechazó el acceso de DentSupply (por ejemplo, porque se revocaron las claves).`,
    'Por eso la conexión quedó revocada y tus ofertas de esa tienda ya no se muestran como vigentes. DentSupply eliminó las credenciales guardadas.',
    'Para volver a sincronizar, conecta tu tienda otra vez desde el panel de integraciones.',
  ];
  return {
    subject: `DentSupply: la conexión con ${platform} quedó revocada`,
    text: [...paragraphs, 'Equipo DentSupply'].join('\n\n'),
    html: [
      ...paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`),
      '<p>Equipo DentSupply</p>',
    ].join('\n'),
  };
}

/**
 * Email to the OWNERs when a PLATFORM_ADMIN pauses or revokes their private
 * integration (HU-058), with the reason the admin gave. No secret or link.
 */
export function integrationStaffActionMail(input: {
  supplierName: string;
  sourceName: string;
  kind: SourceKind;
  action: 'PAUSED' | 'REVOKED';
  reason: string;
}): Omit<SubscriptionMailMessage, 'to'> {
  const platform = PLATFORM_NAME[input.kind] ?? 'tu tienda';
  const paused = input.action === 'PAUSED';
  const paragraphs = [
    paused
      ? `El equipo de DentSupply pausó la conexión "${input.sourceName}" de "${input.supplierName}" con ${platform}. Mientras esté pausada no se sincroniza.`
      : `El equipo de DentSupply revocó la conexión "${input.sourceName}" de "${input.supplierName}" con ${platform}. Se eliminaron las credenciales guardadas y tus ofertas de esa tienda ya no se muestran como vigentes.`,
    `Motivo: ${input.reason}`,
    paused
      ? 'Si tienes dudas, responde a este correo.'
      : 'Para volver a sincronizar, conecta tu tienda otra vez desde el panel de integraciones.',
  ];
  return {
    subject: paused
      ? `DentSupply: tu conexión con ${platform} fue pausada`
      : `DentSupply: tu conexión con ${platform} fue revocada`,
    text: [...paragraphs, 'Equipo DentSupply'].join('\n\n'),
    html: [
      ...paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`),
      '<p>Equipo DentSupply</p>',
    ].join('\n'),
  };
}
