import { createTransport, type Transporter } from 'nodemailer';
import type {
  MailMessage,
  MailerPort,
} from '../../application/ports/mailer.port.js';

export interface SmtpConfig {
  host: string;
  port: number;
  from: string;
  secure?: boolean;
  user?: string;
  pass?: string;
}

/** SMTP adapter (Mailpit in local development). */
export class SmtpMailer implements MailerPort {
  private readonly transport: Transporter;

  constructor(private readonly config: SmtpConfig) {
    this.transport = createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure ?? false,
      auth: config.user ? { user: config.user, pass: config.pass } : undefined,
      connectionTimeout: 5000,
      greetingTimeout: 5000,
      socketTimeout: 10000,
    });
  }

  async send(message: MailMessage): Promise<void> {
    await this.transport.sendMail({
      from: this.config.from,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
    });
  }
}
