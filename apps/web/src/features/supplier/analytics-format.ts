import type { WeekFigure } from '@/lib/api/types';

export const BELOW_THRESHOLD_TEXT = 'menos de 5';
export const INCOMPLETE_TEXT = 'datos incompletos';
export const IN_PROGRESS_TEXT = 'en curso';

/**
 * What a closed week shows (HU-055): the number only above the privacy
 * threshold; otherwise why there is none. Nothing is ever estimated.
 */
export function describeFigure(figure: WeekFigure): string {
  switch (figure.status) {
    case 'OK':
      return String(figure.appearances);
    case 'BELOW_THRESHOLD':
      return BELOW_THRESHOLD_TEXT;
    case 'INCOMPLETE':
      return INCOMPLETE_TEXT;
  }
}

/** Numeric value of a figure for the bar; null when there is no number. */
export const figureValue = (figure: WeekFigure): number | null =>
  figure.status === 'OK' ? figure.appearances : null;

const week = new Intl.DateTimeFormat('es-CL', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

/** "30 nov" for a week that starts on that Monday (a date, not an instant). */
export function formatWeekStart(weekStart: string): string {
  return week.format(new Date(`${weekStart}T00:00:00.000Z`));
}
