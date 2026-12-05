import { randomBytes } from 'node:crypto';
import type { PrismaClient } from '@dentsupply/db';
import { anonymizeActor, weekStartOf } from '../domain/analytics-week.js';
import {
  noopLogger,
  systemClock,
  type Clock,
  type LoggerPort,
} from '../application/ports.js';
import {
  ANALYTICS_KEY_TTL_SECONDS,
  analyticsKeys,
  type AnalyticsRedis,
} from './redis-port.js';

/** One publication returned by an interactive search. */
export interface AppearedPublication {
  publicationId: string;
  supplierId: string;
}

export interface AppearanceRecorderDeps {
  redis: AnalyticsRedis;
  prisma: PrismaClient;
  clock?: Clock;
  logger?: LoggerPort;
}

/**
 * Counts the appearances of publications in interactive searches (HU-055).
 *
 * What is kept, and only in Redis until the week closes: a counter per
 * publication and supplier, and a HyperLogLog of anonymized actors (HMAC of
 * the actor id with a weekly random salt). No user, query, IP, hour or region
 * is stored anywhere, and the salt is deleted when the week closes.
 *
 * Counting must never break or slow down a search: `recordSafely` never
 * throws and is meant to be called without awaiting. When it fails, the week
 * is flagged incomplete in the database (no estimate is ever made).
 */
export class AppearanceRecorder {
  private readonly clock: Clock;
  private readonly logger: LoggerPort;

  constructor(private readonly deps: AppearanceRecorderDeps) {
    this.clock = deps.clock ?? systemClock;
    this.logger = deps.logger ?? noopLogger;
  }

  /** Fire-and-forget entry point: never rejects. */
  recordSafely(actorId: string, offers: AppearedPublication[]): void {
    const now = this.clock.now();
    void this.record(actorId, offers, now).catch(async (error: unknown) => {
      this.logger.error(
        { errorCode: error instanceof Error ? error.name : 'UnknownError' },
        'analytics counting failed',
      );
      await this.flagIncomplete(weekStartOf(now));
    });
  }

  async record(
    actorId: string,
    offers: AppearedPublication[],
    now: Date = this.clock.now(),
  ): Promise<void> {
    const unique = [
      ...new Map(offers.map((o) => [o.publicationId, o])).values(),
    ];
    if (unique.length === 0) return;
    const { redis } = this.deps;
    const week = weekStartOf(now);
    const saltKey = analyticsKeys.salt(week);
    await redis.set(
      saltKey,
      randomBytes(32).toString('hex'),
      'EX',
      ANALYTICS_KEY_TTL_SECONDS,
      'NX',
    );
    const salt = await redis.get(saltKey);
    if (!salt) throw new Error('ANALYTICS_SALT_UNAVAILABLE');
    const person = anonymizeActor(actorId, salt);

    const perSupplier = new Map<string, number>();
    const pipeline = redis.pipeline();
    const ttl = ANALYTICS_KEY_TTL_SECONDS;
    for (const offer of unique) {
      const hll = analyticsKeys.publicationPeople(week, offer.publicationId);
      pipeline
        .pfadd(hll, person)
        .expire(hll, ttl)
        .hincrby(analyticsKeys.publicationCounts(week), offer.publicationId, 1);
      perSupplier.set(
        offer.supplierId,
        (perSupplier.get(offer.supplierId) ?? 0) + 1,
      );
    }
    for (const [supplierId, count] of perSupplier) {
      const hll = analyticsKeys.supplierPeople(week, supplierId);
      pipeline
        .pfadd(hll, person)
        .expire(hll, ttl)
        .hincrby(analyticsKeys.supplierCounts(week), supplierId, count);
    }
    pipeline
      .expire(analyticsKeys.publicationCounts(week), ttl)
      .expire(analyticsKeys.supplierCounts(week), ttl)
      .sadd(analyticsKeys.weeks, week);
    const results = await pipeline.exec();
    if (results === null) throw new Error('ANALYTICS_PIPELINE_ABORTED');
    for (const [error] of results) if (error) throw error;
  }

  /** Marks the week as "datos incompletos" (best effort, never throws). */
  async flagIncomplete(week: string): Promise<void> {
    try {
      await this.deps.prisma.analyticsWeek.upsert({
        where: { weekStart: new Date(`${week}T00:00:00.000Z`) },
        create: {
          weekStart: new Date(`${week}T00:00:00.000Z`),
          incomplete: true,
        },
        update: { incomplete: true },
      });
    } catch (error) {
      this.logger.error(
        { errorCode: error instanceof Error ? error.name : 'UnknownError' },
        'analytics incomplete flag failed',
      );
    }
  }
}
