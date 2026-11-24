import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

export const VISITOR_COOKIE_NAME = 'dentsupply.visitor';
/** One year, as decided in HU-001. */
export const VISITOR_COOKIE_MAX_AGE_MS = 365 * 24 * 60 * 60 * 1000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function signature(secret: string, id: string): string {
  return createHmac('sha256', secret)
    .update('visitor:')
    .update(id)
    .digest('base64url');
}

/** `<uuid>.<hmac>`: the id is random; the HMAC proves the server issued it. */
export function signVisitorId(secret: string, id: string): string {
  return `${id}.${signature(secret, id)}`;
}

export function newVisitorId(): string {
  return randomUUID();
}

/**
 * Returns the visitor id when the cookie value is well formed AND correctly
 * signed; anything else (tampered, truncated, foreign) is "no visitor".
 */
export function verifyVisitorCookie(
  secret: string,
  value: string | undefined,
): string | null {
  if (!value) return null;
  const dot = value.indexOf('.');
  if (dot !== 36) return null;
  const id = value.slice(0, dot);
  const given = Buffer.from(value.slice(dot + 1));
  if (!UUID.test(id)) return null;
  const expected = Buffer.from(signature(secret, id));
  if (given.length !== expected.length) return null;
  return timingSafeEqual(given, expected) ? id : null;
}

/** Minimal Cookie header parser (the API has no cookie middleware). */
export function readCookie(
  header: string | undefined,
  name: string,
): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() !== name) continue;
    const raw = part.slice(eq + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return undefined;
    }
  }
  return undefined;
}
