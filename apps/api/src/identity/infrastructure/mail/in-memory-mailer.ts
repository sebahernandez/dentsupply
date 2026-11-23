import type {
  MailMessage,
  MailerPort,
} from '../../application/ports/mailer.port.js';

/** Test double: records messages and can simulate an unavailable relay. */
export class InMemoryMailer implements MailerPort {
  readonly outbox: MailMessage[] = [];
  failing = false;

  async send(message: MailMessage): Promise<void> {
    if (this.failing) {
      throw new Error('simulated mail relay failure');
    }
    this.outbox.push(message);
  }

  to(email: string): MailMessage[] {
    return this.outbox.filter((m) => m.to === email);
  }

  last(email: string): MailMessage | undefined {
    return this.to(email).at(-1);
  }

  clear(): void {
    this.outbox.length = 0;
  }
}

/** Extracts the first http(s) link from a message text body. */
export function extractLink(message: MailMessage | undefined): string {
  const match = message?.text.match(/https?:\/\/\S+/);
  if (!match) throw new Error('no link found in message');
  return match[0];
}

/** Extracts the `token` query parameter from the first link of a message. */
export function extractToken(message: MailMessage | undefined): string {
  const token = new URL(extractLink(message)).searchParams.get('token');
  if (!token) throw new Error('no token found in message link');
  return token;
}
