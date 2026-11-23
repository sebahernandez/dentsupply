/** Emails are stored trimmed and lowercased; this is the only normalizer. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
