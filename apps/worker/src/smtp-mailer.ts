import { createTransport, type Transporter } from 'nodemailer';
import type {
  SubscriptionMailer,
  SubscriptionMailMessage,
} from '@dentsupply/catalog';

export interface SmtpConfig {
  host: string;
  port: number;
  from: string;
  secure: boolean;
  user?: string;
  pass?: string;
}

/**
 * SMTP settings from the same variables the API uses (SMTP_HOST, SMTP_PORT,
 * MAIL_FROM, SMTP_SECURE, SMTP_USER, SMTP_PASS). Outside production they
 * default to the local Mailpit sink; in production the host must be set.
 */
export function loadSmtpConfig(
  env: NodeJS.ProcessEnv = process.env,
): SmtpConfig {
  const production = env.NODE_ENV === 'production';
  const need = (name: string, fallback: string): string => {
    const value = env[name]?.trim();
    if (value) return value;
    if (production) throw new Error(`${name} is not set`);
    return fallback;
  };
  return {
    host: need('SMTP_HOST', '127.0.0.1'),
    port: Number(need('SMTP_PORT', '1025')),
    from: need('MAIL_FROM', 'DentSupply <no-reply@dentsupply.local>'),
    secure: env.SMTP_SECURE === 'true',
    user: env.SMTP_USER || undefined,
    pass: env.SMTP_PASS || undefined,
  };
}

/** SMTP adapter of the subscription reminders (Mailpit in local development). */
export class SmtpMailer implements SubscriptionMailer {
  private readonly transport: Transporter;

  constructor(private readonly config: SmtpConfig) {
    this.transport = createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: config.user ? { user: config.user, pass: config.pass } : undefined,
      connectionTimeout: 5000,
      greetingTimeout: 5000,
      socketTimeout: 10000,
    });
  }

  async send(message: SubscriptionMailMessage): Promise<void> {
    await this.transport.sendMail({
      from: this.config.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
  }
}
