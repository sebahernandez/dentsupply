const SECOND = 1000;
const DAY_SECONDS = 24 * 60 * 60;

/** HU-009 session lifetimes. */
export const SESSION_IDLE_EXPIRY_SECONDS = 7 * DAY_SECONDS;
export const SESSION_REFRESH_AGE_SECONDS = 1 * DAY_SECONDS;
/** Absolute cap measured from the creation of the session. */
export const SESSION_ABSOLUTE_MAX_MS = 30 * DAY_SECONDS * SECOND;

/** Single-use link lifetimes (docs/DECISIONS.md, 23-11-2026). */
export const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * SECOND;
export const EMAIL_CHANGE_TTL_MS = 24 * 60 * 60 * SECOND;
export const PASSWORD_RESET_TTL_SECONDS = 60 * 60;

/** How recent a Google sign-in must be to confirm an identity-sensitive change. */
export const RECENT_GOOGLE_AUTH_MS = 5 * 60 * SECOND;

export function isPastAbsoluteLifetime(
  createdAt: Date | string | number,
  now: number = Date.now(),
): boolean {
  return now - new Date(createdAt).getTime() >= SESSION_ABSOLUTE_MAX_MS;
}
