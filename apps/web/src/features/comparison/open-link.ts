import { isSafeChannelHref } from '@/features/search/contact-links';

/**
 * Opens a link the user asked for (HU-049). Only https, mailto and tel links
 * are opened, in another browsing context that cannot reach this page. It
 * runs from a click handler: nothing is ever opened on its own.
 */
export function openExternal(href: string): boolean {
  if (!isSafeChannelHref(href)) return false;
  window.open(href, '_blank', 'noopener,noreferrer');
  return true;
}

/** Copies text to the clipboard; false when the browser does not allow it. */
export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
