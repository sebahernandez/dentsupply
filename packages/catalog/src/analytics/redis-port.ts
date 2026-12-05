/** The result of one command of a pipeline (ioredis shape). */
export type PipelineResult = [Error | null, unknown][] | null;

export interface AnalyticsPipeline {
  pfadd(key: string, ...elements: string[]): AnalyticsPipeline;
  hincrby(key: string, field: string, increment: number): AnalyticsPipeline;
  sadd(key: string, ...members: string[]): AnalyticsPipeline;
  expire(key: string, seconds: number): AnalyticsPipeline;
  exec(): Promise<PipelineResult>;
}

/**
 * The part of a Redis client the analytics need (HU-055). ioredis satisfies it
 * as is; tests may pass a fake. The API and the worker each own their client.
 */
export interface AnalyticsRedis {
  set(
    key: string,
    value: string,
    mode: 'EX',
    seconds: number,
    nx: 'NX',
  ): Promise<unknown>;
  get(key: string): Promise<string | null>;
  pipeline(): AnalyticsPipeline;
  pfcount(key: string): Promise<number>;
  hgetall(key: string): Promise<Record<string, string>>;
  smembers(key: string): Promise<string[]>;
  srem(key: string, ...members: string[]): Promise<number>;
  del(...keys: string[]): Promise<number>;
}

/** Everything of an open week expires on its own as a last resort (21 days). */
export const ANALYTICS_KEY_TTL_SECONDS = 21 * 24 * 3600;

export const analyticsKeys = {
  weeks: 'analytics:weeks',
  salt: (week: string) => `analytics:salt:${week}`,
  publicationPeople: (week: string, id: string) =>
    `analytics:hll:${week}:p:${id}`,
  supplierPeople: (week: string, id: string) => `analytics:hll:${week}:s:${id}`,
  publicationCounts: (week: string) => `analytics:cnt:${week}:p`,
  supplierCounts: (week: string) => `analytics:cnt:${week}:s`,
};
