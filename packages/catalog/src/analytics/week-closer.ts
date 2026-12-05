import type { PrismaClient } from '@dentsupply/db';
import { isWeekClosed, weekStartOf } from '../domain/analytics-week.js';
import {
  noopLogger,
  systemClock,
  type Clock,
  type LoggerPort,
} from '../application/ports.js';
import { analyticsKeys, type AnalyticsRedis } from './redis-port.js';

export interface WeekCloserDeps {
  redis: AnalyticsRedis;
  prisma: PrismaClient;
  clock?: Clock;
  logger?: LoggerPort;
}

export interface CloseResult {
  weeksClosed: string[];
  publicationRows: number;
  supplierRows: number;
}

const asDate = (week: string) => new Date(`${week}T00:00:00.000Z`);

/**
 * Closes the weeks that are over (HU-055): persists ONLY the distinct count
 * and the appearance count of each publication and supplier, then deletes the
 * HyperLogLog keys, the counters and the weekly salt. Idempotent: rows are
 * inserted once and the keys are deleted only after the rows are stored, so a
 * failure in between is repaired by the next run.
 */
export class WeekCloser {
  private readonly clock: Clock;
  private readonly logger: LoggerPort;

  constructor(private readonly deps: WeekCloserDeps) {
    this.clock = deps.clock ?? systemClock;
    this.logger = deps.logger ?? noopLogger;
  }

  async closeFinishedWeeks(now: Date = this.clock.now()): Promise<CloseResult> {
    const { redis, prisma } = this.deps;
    const result: CloseResult = {
      weeksClosed: [],
      publicationRows: 0,
      supplierRows: 0,
    };
    const open = (await redis.smembers(analyticsKeys.weeks))
      .filter((week) => /^\d{4}-\d{2}-\d{2}$/.test(week))
      .filter((week) => isWeekClosed(week, now))
      .sort();
    for (const week of open) {
      const rows = await this.closeWeek(week, now);
      result.weeksClosed.push(week);
      result.publicationRows += rows.publications;
      result.supplierRows += rows.suppliers;
    }
    // Weeks flagged incomplete that never had data in Redis are closed too.
    await prisma.analyticsWeek.updateMany({
      where: {
        closedAt: null,
        weekStart: { lt: asDate(weekStartOf(now)) },
      },
      data: { closedAt: now },
    });
    return result;
  }

  private async closeWeek(
    week: string,
    now: Date,
  ): Promise<{ publications: number; suppliers: number }> {
    const { redis, prisma } = this.deps;
    const pubCounts = await redis.hgetall(
      analyticsKeys.publicationCounts(week),
    );
    const supCounts = await redis.hgetall(analyticsKeys.supplierCounts(week));
    const pubIds = Object.keys(pubCounts);
    const supIds = Object.keys(supCounts);

    const publications = pubIds.length
      ? await prisma.publication.findMany({
          where: { id: { in: pubIds } },
          select: { id: true, supplierId: true },
        })
      : [];
    const supplierOf = new Map(publications.map((p) => [p.id, p.supplierId]));
    const suppliers = supIds.length
      ? await prisma.supplier.findMany({
          where: { id: { in: supIds } },
          select: { id: true },
        })
      : [];
    const knownSuppliers = new Set(suppliers.map((s) => s.id));

    const pubRows = [] as {
      publicationId: string;
      supplierId: string;
      weekStart: Date;
      appearances: number;
      distinctPeople: number;
    }[];
    for (const id of pubIds) {
      const supplierId = supplierOf.get(id);
      if (!supplierId) continue;
      pubRows.push({
        publicationId: id,
        supplierId,
        weekStart: asDate(week),
        appearances: Number(pubCounts[id]),
        distinctPeople: await redis.pfcount(
          analyticsKeys.publicationPeople(week, id),
        ),
      });
    }
    const supRows = [] as {
      supplierId: string;
      weekStart: Date;
      appearances: number;
      distinctPeople: number;
    }[];
    for (const id of supIds) {
      if (!knownSuppliers.has(id)) continue;
      supRows.push({
        supplierId: id,
        weekStart: asDate(week),
        appearances: Number(supCounts[id]),
        distinctPeople: await redis.pfcount(
          analyticsKeys.supplierPeople(week, id),
        ),
      });
    }

    await prisma.$transaction([
      prisma.publicationWeekStat.createMany({
        data: pubRows,
        skipDuplicates: true,
      }),
      prisma.supplierWeekStat.createMany({
        data: supRows,
        skipDuplicates: true,
      }),
      prisma.analyticsWeek.upsert({
        where: { weekStart: asDate(week) },
        create: { weekStart: asDate(week), closedAt: now },
        update: { closedAt: now },
      }),
    ]);

    // Only now the identity-adjacent state is discarded: the HLLs, the salt.
    await redis.del(
      analyticsKeys.salt(week),
      analyticsKeys.publicationCounts(week),
      analyticsKeys.supplierCounts(week),
      ...pubIds.map((id) => analyticsKeys.publicationPeople(week, id)),
      ...supIds.map((id) => analyticsKeys.supplierPeople(week, id)),
    );
    await redis.srem(analyticsKeys.weeks, week);
    this.logger.info(
      { week, publications: pubRows.length, suppliers: supRows.length },
      'analytics week closed',
    );
    return { publications: pubRows.length, suppliers: supRows.length };
  }
}
