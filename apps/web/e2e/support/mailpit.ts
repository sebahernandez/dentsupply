// Reads emails from Mailpit's HTTP API (the dev/e2e SMTP sink of docker compose).

const MAILPIT_URL = process.env.MAILPIT_URL ?? 'http://localhost:8025';

interface MessageSummary {
  ID: string;
  Subject: string;
  Created: string;
}

export interface Mail {
  id: string;
  subject: string;
  text: string;
  html: string;
}

async function getJson<T>(path: string): Promise<T> {
  const response = await fetch(`${MAILPIT_URL}${path}`);
  if (!response.ok) {
    throw new Error(`Mailpit ${path} answered ${response.status}`);
  }
  return (await response.json()) as T;
}

/**
 * Waits for the newest email sent to `to` whose subject matches `subject`.
 * Addresses are unique per test, so a recipient search is enough to isolate it.
 */
export async function waitForMail(
  to: string,
  subject: RegExp,
  {
    timeoutMs = 15_000,
    notBefore = 0,
  }: { timeoutMs?: number; notBefore?: number } = {},
): Promise<Mail> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const { messages } = await getJson<{ messages: MessageSummary[] }>(
      `/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`,
    );
    const match = messages
      .filter(
        (message) =>
          subject.test(message.Subject) &&
          new Date(message.Created).getTime() >= notBefore,
      )
      .sort((a, b) => b.Created.localeCompare(a.Created))[0];
    if (match) {
      const full = await getJson<{ Text: string; HTML: string }>(
        `/api/v1/message/${match.ID}`,
      );
      return {
        id: match.ID,
        subject: match.Subject,
        text: full.Text,
        html: full.HTML,
      };
    }
    if (Date.now() > deadline) {
      throw new Error(
        `No email to ${to} matching ${subject} within ${timeoutMs}ms`,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** Asserts no email matching `subject` was delivered to `to`. */
export async function countMails(to: string, subject: RegExp): Promise<number> {
  const { messages } = await getJson<{ messages: MessageSummary[] }>(
    `/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`,
  );
  return messages.filter((message) => subject.test(message.Subject)).length;
}

/** First link in the email body that points at `pathname` of the web app. */
export function linkTo(mail: Mail, pathname: string): string {
  const links = mail.text.match(/https?:\/\/[^\s"<>]+/g) ?? [];
  const found = links.find((link) => new URL(link).pathname === pathname);
  if (!found) {
    throw new Error(
      `No ${pathname} link in email "${mail.subject}": ${mail.text}`,
    );
  }
  return found;
}

/** Path + query of a link, to open it through Playwright's baseURL. */
export function relative(link: string): string {
  const url = new URL(link);
  return `${url.pathname}${url.search}`;
}
