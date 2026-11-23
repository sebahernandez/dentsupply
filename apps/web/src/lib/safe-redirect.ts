/**
 * Returns `next` only when it is a same-origin relative path; otherwise the
 * fallback. Blocks open redirects such as `//evil.test`, `/\evil.test` or
 * absolute URLs carried in a `next` query parameter.
 */
export function safeNext(
  next: string | null | undefined,
  fallback = '/clinics',
): string {
  if (!next) return fallback;
  if (!next.startsWith('/')) return fallback;
  if (next.startsWith('//') || next.startsWith('/\\')) return fallback;
  if (/[\u0000-\u001f]/.test(next)) return fallback;
  return next;
}

/** `/sign-in?next=<path>` for a gated path. */
export function withNext(path: string, next: string): string {
  return `${path}?next=${encodeURIComponent(next)}`;
}
