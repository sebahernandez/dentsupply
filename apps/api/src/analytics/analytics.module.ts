import { Inject, Injectable, Module, OnModuleDestroy } from '@nestjs/common';
import { Redis } from 'ioredis';
import type { PrismaClient } from '@dentsupply/db';
import { AppearanceRecorder, type AnalyticsRedis } from '@dentsupply/catalog';
import { CLOCK, type Clock } from '../clinics/application/ports/clock.port.js';
import { SystemClock } from '../clinics/infrastructure/system-clock.js';
import { PRISMA } from '../database.module.js';

export const ANALYTICS_REDIS = Symbol('ANALYTICS_REDIS');

/**
 * The analytics Redis client (HU-055). It must never slow a search down:
 * connection is lazy, commands fail fast (no offline queue, one attempt) and
 * time out quickly, so an unreachable Redis becomes an "incomplete week", not
 * a slow or failed search.
 */
export function createAnalyticsRedis(env: NodeJS.ProcessEnv): Redis {
  return new Redis(env.REDIS_URL ?? 'redis://localhost:6379', {
    lazyConnect: true,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    commandTimeout: 500,
    connectTimeout: 500,
    retryStrategy: (attempt) => Math.min(attempt * 200, 5_000),
  });
}

@Injectable()
class AnalyticsRedisLifecycle implements OnModuleDestroy {
  constructor(@Inject(ANALYTICS_REDIS) private readonly redis: Redis) {}

  onModuleDestroy(): void {
    this.redis.disconnect();
  }
}

/** Aggregated analytics (HU-055): counts the appearances of searches. */
@Module({
  providers: [
    { provide: CLOCK, useClass: SystemClock },
    {
      provide: ANALYTICS_REDIS,
      useFactory: () => {
        const redis = createAnalyticsRedis(process.env);
        // A connection error is handled per command; this only keeps the
        // client from raising an unhandled 'error' event.
        redis.on('error', () => undefined);
        redis.connect().catch(() => undefined);
        return redis;
      },
    },
    AnalyticsRedisLifecycle,
    {
      provide: AppearanceRecorder,
      inject: [ANALYTICS_REDIS, PRISMA, CLOCK],
      useFactory: (redis: Redis, prisma: PrismaClient, clock: Clock) =>
        new AppearanceRecorder({
          redis: redis as unknown as AnalyticsRedis,
          prisma,
          clock,
        }),
    },
  ],
  exports: [AppearanceRecorder, ANALYTICS_REDIS],
})
export class AnalyticsModule {}
