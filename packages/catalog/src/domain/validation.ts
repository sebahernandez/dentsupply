import type { FeedItem, SourceKind } from './types.js';

export type InvalidReason =
  'MISSING_TITLE' | 'MISSING_EXTERNAL_ID' | 'URL_NOT_HTTPS';

/**
 * Minimum validity of a publication (HU-024): title, external id and an https
 * URL. Supplier files (FILE_IMPORT) may omit the URL, since many suppliers sell
 * without an online store (decision of 06-12-2026); a URL that is present must
 * still be https for every kind of source.
 */
export function validateItem(
  item: FeedItem,
  sourceKind: SourceKind,
): InvalidReason[] {
  const reasons: InvalidReason[] = [];
  if (!item.title || item.title.trim() === '') reasons.push('MISSING_TITLE');
  if (!item.externalId || item.externalId.trim() === '') {
    reasons.push('MISSING_EXTERNAL_ID');
  }
  const urlAbsent = !item.url || item.url.trim() === '';
  const urlOptional = sourceKind === 'FILE_IMPORT';
  if (!(urlAbsent && urlOptional) && !isHttpsUrl(item.url)) {
    reasons.push('URL_NOT_HTTPS');
  }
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
