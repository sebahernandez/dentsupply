import { createHmac } from 'node:crypto';

/**
 * Weeks of the aggregated analytics (HU-055): Monday to Sunday in
 * America/Santiago. A week is identified by the local date of its Monday
 * ("2026-12-07"), which is also the DATE stored in the counters.
 */
export const ANALYTICS_TIME_ZONE = 'America/Santiago';
/** Distinct people below this are never shown (privacy threshold, HU-055). */
export const PRIVACY_THRESHOLD = 5;
/** Weeks shown to a supplier. */
export const ANALYTICS_WINDOW_WEEKS = 12;

const DATE_PARTS = new Intl.DateTimeFormat('en-CA', {
  timeZone: ANALYTICS_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** The local calendar date (America/Santiago) of an instant: "2026-12-05". */
export function santiagoDate(instant: Date): string {
  const parts = Object.fromEntries(
    DATE_PARTS.formatToParts(instant).map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

const DAY_MS = 24 * 3_600_000;

/** Adds calendar days to an ISO local date (no time zone involved). */
export function addDays(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + days)).toISOString().slice(0, 10);
}

/** The Monday (local date) of the week that contains the instant. */
export function weekStartOf(instant: Date): string {
  const local = santiagoDate(instant);
  const [y, m, d] = local.split('-').map(Number);
  const weekday = new Date(Date.UTC(y!, m! - 1, d!)).getUTCDay(); // 0 = Sunday
  const sinceMonday = (weekday + 6) % 7;
  return addDays(local, -sinceMonday);
}

/** The `count` weeks that ended before the current one, oldest first. */
export function closedWeeks(now: Date, count: number): string[] {
  const current = weekStartOf(now);
  return Array.from({ length: count }, (_, i) =>
    addDays(current, -7 * (count - i)),
  );
}

/** True when the week (identified by its Monday) is over at `now`. */
export function isWeekClosed(weekStart: string, now: Date): boolean {
  return weekStart < weekStartOf(now);
}

/**
 * Anonymized identifier of a person for one week: an HMAC of the actor id with
 * the weekly random salt. The salt lives only in Redis and is deleted when the
 * week closes, so the identifier can never be linked back afterwards.
 */
export function anonymizeActor(actorId: string, weeklySalt: string): string {
  return createHmac('sha256', weeklySalt).update(actorId).digest('base64url');
}

/** A week as a supplier sees it: numbers, or why there are none. */
export type WeekFigure =
  | { weekStart: string; status: 'OK'; appearances: number }
  | { weekStart: string; status: 'BELOW_THRESHOLD' }
  | { weekStart: string; status: 'INCOMPLETE' };

/** Applies the privacy threshold and the incomplete marker to one week. */
export function figureOf(input: {
  weekStart: string;
  incomplete: boolean;
  appearances: number;
  distinctPeople: number;
}): WeekFigure {
  if (input.incomplete) {
    return { weekStart: input.weekStart, status: 'INCOMPLETE' };
  }
  if (input.distinctPeople < PRIVACY_THRESHOLD) {
    return { weekStart: input.weekStart, status: 'BELOW_THRESHOLD' };
  }
  return {
    weekStart: input.weekStart,
    status: 'OK',
    appearances: input.appearances,
  };
}

export { DAY_MS as ANALYTICS_DAY_MS };
