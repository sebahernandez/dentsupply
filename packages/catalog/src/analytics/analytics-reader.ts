import type { PrismaClient } from '@dentsupply/db';
import {
  ANALYTICS_WINDOW_WEEKS,
  closedWeeks,
  figureOf,
  weekStartOf,
  type WeekFigure,
} from '../domain/analytics-week.js';

export interface SupplierAnalyticsView {
  /** Oldest first; always the last 12 closed weeks. */
  weeks: string[];
  /**
   * The current week is not over: it is reported as in progress, with no
   * numbers, and is never part of the 12 closed weeks (HU-055).
   */
  openWeek: { weekStart: string; status: 'IN_PROGRESS' };
  total: WeekFigure[];
  publications: {
    publicationId: string;
    title: string | null;
    code: string | null;
    weeks: WeekFigure[];
  }[];
}

const iso = (date: Date) => date.toISOString().slice(0, 10);

/**
 * Reads the aggregated analytics of one supplier (HU-055): the last 12 closed
 * weeks per publication and in total. A week below the privacy threshold, or
 * whose counting failed, never carries numbers.
 */
export async function readSupplierAnalytics(
  prisma: PrismaClient,
  supplierId: string,
  now: Date,
): Promise<SupplierAnalyticsView> {
  const weeks = closedWeeks(now, ANALYTICS_WINDOW_WEEKS);
  const from = new Date(`${weeks[0]!}T00:00:00.000Z`);
  const to = new Date(`${weeks[weeks.length - 1]!}T00:00:00.000Z`);
  const range = { gte: from, lte: to };
  const [states, totals, rows] = await Promise.all([
    prisma.analyticsWeek.findMany({
      where: { weekStart: range, incomplete: true },
      select: { weekStart: true },
    }),
    prisma.supplierWeekStat.findMany({
      where: { supplierId, weekStart: range },
    }),
    prisma.publicationWeekStat.findMany({
      where: { supplierId, weekStart: range },
      include: { publication: { select: { title: true, sku: true } } },
      orderBy: [{ publicationId: 'asc' }, { weekStart: 'asc' }],
    }),
  ]);
  const incomplete = new Set(states.map((s) => iso(s.weekStart)));
  const figureFor = (
    week: string,
    stat: { appearances: number; distinctPeople: number } | undefined,
  ) =>
    figureOf({
      weekStart: week,
      incomplete: incomplete.has(week),
      appearances: stat?.appearances ?? 0,
      distinctPeople: stat?.distinctPeople ?? 0,
    });

  const totalByWeek = new Map(totals.map((t) => [iso(t.weekStart), t]));
  const byPublication = new Map<string, typeof rows>();
  for (const row of rows) {
    byPublication.set(row.publicationId, [
      ...(byPublication.get(row.publicationId) ?? []),
      row,
    ]);
  }
  return {
    weeks,
    openWeek: { weekStart: weekStartOf(now), status: 'IN_PROGRESS' },
    total: weeks.map((week) => figureFor(week, totalByWeek.get(week))),
    publications: [...byPublication.entries()].map(([publicationId, list]) => {
      const byWeek = new Map(list.map((r) => [iso(r.weekStart), r]));
      return {
        publicationId,
        title: list[0]!.publication.title,
        code: list[0]!.publication.sku,
        weeks: weeks.map((week) => figureFor(week, byWeek.get(week))),
      };
    }),
  };
}
