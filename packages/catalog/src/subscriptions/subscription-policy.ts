/**
 * Subscription rules (HU-040), free of I/O so they can be unit tested.
 *
 * A period is the half-open interval [startsAt, endsAt): the subscription is
 * in force at `startsAt` and stops being in force exactly at `endsAt`. There
 * is no grace period. A renewal that starts exactly when the previous period
 * ends is therefore valid and leaves no gap.
 */

export const SUBSCRIPTION_TIME_ZONE = 'America/Santiago';
export const DAY_MS = 24 * 60 * 60 * 1000;
/** Days before the end at which the OWNERs are warned (14 first, then 3). */
export const REMINDER_THRESHOLDS_DAYS: readonly number[] = [14, 3];

export interface PeriodRange {
  startsAt: Date;
  endsAt: Date;
}

export type PeriodRejection = 'ENDS_NOT_AFTER_START' | 'OVERLAPS';

/** Why a new period cannot be registered, or null when it can. */
export function rejectPeriod(
  candidate: PeriodRange,
  existing: readonly PeriodRange[],
): PeriodRejection | null {
  if (candidate.endsAt.getTime() <= candidate.startsAt.getTime()) {
    return 'ENDS_NOT_AFTER_START';
  }
  const overlaps = existing.some(
    (period) =>
      candidate.startsAt.getTime() < period.endsAt.getTime() &&
      period.startsAt.getTime() < candidate.endsAt.getTime(),
  );
  return overlaps ? 'OVERLAPS' : null;
}

export type SubscriptionState = 'ACTIVE' | 'UPCOMING' | 'EXPIRED' | 'NONE';

export interface SubscriptionStatus {
  state: SubscriptionState;
  /** Moment the current coverage stops (contiguous periods are chained). */
  validUntil: Date | null;
  /** Start of the next period when the subscription has not started yet. */
  startsAt: Date | null;
}

const inForce = (period: PeriodRange, now: Date): boolean =>
  period.startsAt.getTime() <= now.getTime() &&
  now.getTime() < period.endsAt.getTime();

/** Whether a period is in force at `now`. */
export function isSubscribed(
  periods: readonly PeriodRange[],
  now: Date,
): boolean {
  return periods.some((period) => inForce(period, now));
}

/**
 * End of the coverage that is in force at `now`: the end of the current
 * period, extended through every period that starts exactly where the
 * previous one ends. Null when nothing is in force.
 */
export function coverageEnd(
  periods: readonly PeriodRange[],
  now: Date,
): Date | null {
  const current = periods.find((period) => inForce(period, now));
  if (!current) return null;
  let end = current.endsAt;
  for (;;) {
    const next = periods.find(
      (period) => period.startsAt.getTime() === end.getTime(),
    );
    if (!next) return end;
    end = next.endsAt;
  }
}

/** Subscription status computed from the periods and the current time. */
export function subscriptionStatus(
  periods: readonly PeriodRange[],
  now: Date,
): SubscriptionStatus {
  const validUntil = coverageEnd(periods, now);
  if (validUntil) return { state: 'ACTIVE', validUntil, startsAt: null };
  const upcoming = periods
    .filter((period) => period.startsAt.getTime() > now.getTime())
    .sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime())[0];
  if (upcoming) {
    return { state: 'UPCOMING', validUntil: null, startsAt: upcoming.startsAt };
  }
  return {
    state: periods.length > 0 ? 'EXPIRED' : 'NONE',
    validUntil: null,
    startsAt: null,
  };
}

/**
 * Reminder thresholds already crossed (remaining time <= threshold) at `now`
 * for a coverage ending at `endsAt`, smallest first.
 */
export function crossedThresholds(endsAt: Date, now: Date): number[] {
  const remaining = endsAt.getTime() - now.getTime();
  if (remaining <= 0) return [];
  return REMINDER_THRESHOLDS_DAYS.filter(
    (days) => remaining <= days * DAY_MS,
  ).sort((a, b) => a - b);
}

// ---- Time zone (America/Santiago) -----------------------------------------

const PARTS = new Intl.DateTimeFormat('en-US', {
  timeZone: SUBSCRIPTION_TIME_ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/** Offset of America/Santiago from UTC (ms) at the given instant. */
function offsetAt(utcMs: number): number {
  const parts = Object.fromEntries(
    PARTS.formatToParts(new Date(utcMs)).map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return asUtc - Math.floor(utcMs / 1000) * 1000;
}

const LOCAL = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?$/;

/**
 * Reads a wall-clock date or date-time of America/Santiago ("2026-12-31" or
 * "2026-12-31T23:59[:ss]", no offset) as the exact instant. A date alone means
 * 00:00 of that day. A local time that does not exist (the spring-forward gap)
 * resolves to the first valid instant after it. Returns null for text that is
 * not a real calendar date or carries an offset.
 */
export function parseSantiagoLocal(input: string): Date | null {
  const match = LOCAL.exec(input.trim());
  if (!match) return null;
  const [year, month, day, hour = 0, minute = 0, second = 0] = match
    .slice(1)
    .map((part) => (part === undefined ? 0 : Number(part)));
  const guess = Date.UTC(year!, month! - 1, day!, hour, minute, second);
  const check = new Date(guess);
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month! - 1 ||
    check.getUTCDate() !== day ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return null;
  }
  // The offset before and after any transition within a day of the guess.
  const candidates = [
    guess - offsetAt(guess - DAY_MS),
    guess - offsetAt(guess + DAY_MS),
  ];
  const valid = candidates.filter((c) => offsetAt(c) === guess - c);
  // Ambiguous time (clocks go back): the first occurrence. Nonexistent time
  // (clocks go forward): the first instant after the gap.
  const instant =
    valid.length > 0 ? Math.min(...valid) : Math.max(...candidates);
  return new Date(instant);
}

/** "24-12-2026 18:30" in America/Santiago, for emails and messages. */
export function formatSantiago(date: Date): string {
  const parts = Object.fromEntries(
    PARTS.formatToParts(date).map((p) => [p.type, p.value]),
  );
  return `${parts.day}-${parts.month}-${parts.year} ${parts.hour}:${parts.minute}`;
}
