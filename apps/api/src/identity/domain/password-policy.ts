/**
 * Password policy (HU-007, NIST 800-63B): length only, no composition rules.
 * Breached-password checks and rate limits are still open decisions.
 */
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;
