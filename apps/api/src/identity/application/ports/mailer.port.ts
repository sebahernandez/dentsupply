export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** Outbound email. Implementations must reject when delivery to the relay fails. */
export interface MailerPort {
  send(message: MailMessage): Promise<void>;
}

export const MAILER = Symbol('MAILER');
