import type { ContactChannelKind } from '@dentsupply/db';
import { normalizeContactValue } from '@dentsupply/search';

/** HU-049: above this many characters a link may be cut by the app. */
export const MAX_LINK_LENGTH = 2000;

export interface DraftChannelInput {
  id: string;
  kind: ContactChannelKind;
  /** Value as stored; it is validated again here. */
  value: string;
}

export interface DraftChannelLink {
  channelId: string;
  kind: ContactChannelKind;
  /** The registered value (number, address or page): shown to the user. */
  value: string;
  /** Link with the draft text; null for channels that cannot carry text. */
  href: string | null;
  /** Link that opens the channel with no text (HU-049: too long). */
  hrefWithoutText: string;
  length: number;
  /** The link exceeds MAX_LINK_LENGTH: warn and offer copy + no text. */
  tooLong: boolean;
  carriesText: boolean;
}

/**
 * Builds the links a user may open for a draft, from the supplier's REGISTERED
 * channels only (never invented). Nothing is opened or sent here: the caller
 * returns these and the user's own tap opens them (HU-049).
 */
export function buildDraftChannel(
  channel: DraftChannelInput,
  subject: string,
  body: string,
): DraftChannelLink | null {
  const value = normalizeContactValue(channel.kind, channel.value);
  if (value === null) return null;
  switch (channel.kind) {
    case 'WHATSAPP': {
      const href = `https://wa.me/${value}?text=${encodeURIComponent(body)}`;
      return {
        channelId: channel.id,
        kind: channel.kind,
        value,
        href,
        hrefWithoutText: `https://wa.me/${value}`,
        length: href.length,
        tooLong: href.length > MAX_LINK_LENGTH,
        carriesText: true,
      };
    }
    case 'EMAIL': {
      const crlf = (text: string) => text.replace(/\r?\n/g, '\r\n');
      const href = `mailto:${value}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(crlf(body))}`;
      return {
        channelId: channel.id,
        kind: channel.kind,
        value,
        href,
        hrefWithoutText: `mailto:${value}`,
        length: href.length,
        tooLong: href.length > MAX_LINK_LENGTH,
        carriesText: true,
      };
    }
    case 'PHONE': {
      const href = `tel:${value}`;
      return {
        channelId: channel.id,
        kind: channel.kind,
        value,
        href: null,
        hrefWithoutText: href,
        length: href.length,
        tooLong: false,
        carriesText: false,
      };
    }
    case 'PRODUCT_PAGE':
      return {
        channelId: channel.id,
        kind: channel.kind,
        value,
        href: null,
        hrefWithoutText: value,
        length: value.length,
        tooLong: false,
        carriesText: false,
      };
  }
}
