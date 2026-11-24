import { formatSantiago } from './subscription-policy.js';

/** Outbound email as the subscription jobs need it (API and worker adapters). */
export interface SubscriptionMailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface SubscriptionMailer {
  /** Rejects when the relay cannot deliver. */
  send(message: SubscriptionMailMessage): Promise<void>;
}

const escapeHtml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

/**
 * Reminder to the OWNERs of a supplier (HU-040). Spanish copy; it carries no
 * secret, link or credential: only the company name and the end date.
 */
export function subscriptionReminderMail(input: {
  supplierName: string;
  endsAt: Date;
  daysLeft: number;
}): Omit<SubscriptionMailMessage, 'to'> {
  const when =
    input.daysLeft <= 1
      ? 'vence en menos de un día'
      : `vence en ${input.daysLeft} días`;
  const paragraphs = [
    `La suscripción de "${input.supplierName}" en DentSupply ${when}: termina el ${formatSantiago(input.endsAt)} (hora de Santiago).`,
    'Al vencer se suspenden el panel y las integraciones privadas, y sus ofertas pasan a ser históricas no vigentes. Tus fuentes públicas permitidas no se ven afectadas.',
    'Para renovar, contacta al equipo de DentSupply.',
  ];
  return {
    subject: `Tu suscripción de DentSupply ${when}`,
    text: [...paragraphs, 'Equipo DentSupply'].join('\n\n'),
    html: [
      ...paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`),
      '<p>Equipo DentSupply</p>',
    ].join('\n'),
  };
}
