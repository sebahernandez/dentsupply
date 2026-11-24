import type { ContactChannelKind } from '@/lib/api/types';

export interface ContactChannel {
  kind: ContactChannelKind;
  href: string;
}

/** Schemes a channel may use. The API filters too: this is the second check. */
const ALLOWED_PROTOCOLS = new Set(['https:', 'mailto:', 'tel:']);

export function isSafeChannelHref(href: string): boolean {
  try {
    return ALLOWED_PROTOCOLS.has(new URL(href).protocol);
  } catch {
    return false;
  }
}

/** Only the channels that exist and are safe, in the order the API sent. */
export function safeChannels(channels: ContactChannel[]): ContactChannel[] {
  return channels.filter((channel) => isSafeChannelHref(channel.href));
}

/**
 * Attributes of a channel link (HU-005): it opens in another tab without
 * exposing this page, and only when the user clicks it.
 */
export function channelLinkProps(channel: ContactChannel) {
  return {
    href: channel.href,
    target: '_blank',
    rel: 'noopener noreferrer',
  } as const;
}
