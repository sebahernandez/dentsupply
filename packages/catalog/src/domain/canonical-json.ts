import { createHash } from 'node:crypto';
import type { JsonValue } from './types.js';

/**
 * Serializes JSON with object keys sorted recursively, so that two documents
 * that differ only in key order produce the same text (and the same hash).
 * Array order is significant and preserved.
 */
export function canonicalJson(value: JsonValue): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  const keys = Object.keys(value).sort();
  return `{${keys
    .map(
      (key) =>
        `${JSON.stringify(key)}:${canonicalJson(value[key] as JsonValue)}`,
    )
    .join(',')}}`;
}

/** Stable SHA-256 (hex) of a document's canonical form. */
export function contentHash(value: JsonValue): string {
  return createHash('sha256').update(canonicalJson(value)).digest('hex');
}
