import type { SearchResponse } from '@/lib/api/types';

// Search responses already in the hands of this tab. Accepting a pending
// query or repeating a history entry runs the search on the server (and
// records it); the results page then shows that same answer instead of asking
// again, so the history never gets a second entry. Going back to a page of a
// search seen a moment ago reuses it too. In memory only: a reload searches
// again.

const TTL_MS = 5 * 60 * 1000;
const MAX_ENTRIES = 30;

const entries = new Map<string, { response: SearchResponse; at: number }>();

export function cacheSearch(key: string, response: SearchResponse): void {
  entries.delete(key);
  entries.set(key, { response, at: Date.now() });
  while (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }
}

export function cachedSearch(key: string): SearchResponse | null {
  const entry = entries.get(key);
  if (!entry) return null;
  if (Date.now() - entry.at > TTL_MS) {
    entries.delete(key);
    return null;
  }
  return entry.response;
}

export function clearSearchCache(): void {
  entries.clear();
}
