import type { FeedItem } from './types.js';

export type InvalidReason =
  'MISSING_TITLE' | 'MISSING_EXTERNAL_ID' | 'URL_NOT_HTTPS';

/** Minimum validity of a publication (HU-024): title, external id, https URL. */
export function validateItem(item: FeedItem): InvalidReason[] {
  const reasons: InvalidReason[] = [];
  if (!item.title || item.title.trim() === '') reasons.push('MISSING_TITLE');
  if (!item.externalId || item.externalId.trim() === '') {
    reasons.push('MISSING_EXTERNAL_ID');
  }
  if (!isHttpsUrl(item.url)) reasons.push('URL_NOT_HTTPS');
  return reasons;
}

export function isHttpsUrl(value: string | null): boolean {
  if (!value) return false;
  try {
    return new URL(value.trim()).protocol === 'https:';
  } catch {
    return false;
  }
}
