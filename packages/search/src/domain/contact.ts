import type { ContactChannelKind } from '@dentsupply/db';

/**
 * Contact channels (HU-005). Only https, mailto, tel and WhatsApp links ever
 * leave the API. Values are validated and normalized when written and checked
 * AGAIN when read, so a row inserted by any other path still cannot expose a
 * `javascript:`/`data:`/http link.
 */

export interface ContactLink {
  kind: ContactChannelKind;
  /** Ready-to-open URL (https, mailto or tel). Opened only by a user click. */
  href: string;
}

const MAX_URL_LENGTH = 2048;
const EMAIL =
  /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:"]+$/;
const WHATSAPP_HOSTS = new Set(['wa.me', 'api.whatsapp.com']);

/** A phone number as digits with an optional leading "+" (6 to 15 digits). */
function normalizePhone(raw: string): string | null {
  const trimmed = raw.trim().replace(/^tel:/i, '');
  const plus = trimmed.startsWith('+');
  const digits = trimmed.replace(/[\s().-]/g, '').replace(/^\+/, '');
  if (!/^\d{6,15}$/.test(digits)) return null;
  return plus ? `+${digits}` : digits;
}

function parseHttps(raw: string): URL | null {
  if (raw.length > MAX_URL_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  if (url.hostname === '') return null;
  return url;
}

/** WhatsApp numbers are stored as digits only (E.164 without "+"). */
function normalizeWhatsApp(raw: string): string | null {
  const value = raw.trim();
  if (/^https?:/i.test(value)) {
    const url = parseHttps(value);
    if (!url || !WHATSAPP_HOSTS.has(url.hostname)) return null;
    const fromPath = url.hostname === 'wa.me' ? url.pathname.slice(1) : '';
    const phone = fromPath || url.searchParams.get('phone') || '';
    return /^\d{6,15}$/.test(phone) ? phone : null;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return null;
  const digits = value.replace(/[\s().+-]/g, '');
  return /^\d{6,15}$/.test(digits) ? digits : null;
}

/**
 * Validates and normalizes a channel value for storage. Returns null for
 * anything that is not an allowed channel of that kind.
 */
export function normalizeContactValue(
  kind: ContactChannelKind,
  raw: string,
): string | null {
  if (typeof raw !== 'string') return null;
  switch (kind) {
    case 'WHATSAPP':
      return normalizeWhatsApp(raw);
    case 'PHONE':
      return normalizePhone(raw);
    case 'EMAIL': {
      const address = raw
        .trim()
        .replace(/^mailto:/i, '')
        .toLowerCase();
      return address.length <= 254 && EMAIL.test(address) ? address : null;
    }
    case 'PRODUCT_PAGE': {
      const url = parseHttps(raw);
      return url ? url.href : null;
    }
  }
}

/** The product page of a publication: its https URL, or nothing. */
export function productPageLink(url: string | null): ContactLink | null {
  if (!url) return null;
  const parsed = parseHttps(url);
  return parsed ? { kind: 'PRODUCT_PAGE', href: parsed.href } : null;
}

/**
 * Prefilled message: ONLY the product name and its code. No user data ever
 * goes in (HU-005); the user can edit it before sending.
 */
export function contactMessage(
  productName: string,
  code: string | null,
): string {
  const name = productName.trim();
  return code
    ? `Hola, me interesa el producto ${name} (código ${code}). ¿Me pueden dar más información?`
    : `Hola, me interesa el producto ${name}. ¿Me pueden dar más información?`;
}

/**
 * Builds the link a user may click for a stored channel, or null when the
 * stored value is not a safe, well-formed channel of its kind.
 */
export function toContactLink(
  kind: ContactChannelKind,
  stored: string,
  message: string,
): ContactLink | null {
  const value = normalizeContactValue(kind, stored);
  if (value === null) return null;
  const text = encodeURIComponent(message);
  switch (kind) {
    case 'WHATSAPP':
      return { kind, href: `https://wa.me/${value}?text=${text}` };
    case 'EMAIL':
      return {
        kind,
        href: `mailto:${value}?subject=${encodeURIComponent('Consulta de producto')}&body=${text}`,
      };
    case 'PHONE':
      return { kind, href: `tel:${value}` };
    case 'PRODUCT_PAGE':
      return { kind, href: value };
  }
}
