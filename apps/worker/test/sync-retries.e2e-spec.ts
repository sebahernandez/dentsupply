import { randomUUID } from 'node:crypto';
import { Queue, Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  backoffDelayMs,
  classifyError,
  classifyHttpStatus,
  shouldRetry,
  type ClassifiedFailure,
  type ExecuteRequest,
  type ExecutionOutcome,
  type SyncRunSummary,
} from '@dentsupply/catalog';
import {
  CATALOG_SYNC_JOB,
  handleCatalogSyncJob,
} from '../src/catalog-sync-job.js';
import { SYNC_JOB_OPTIONS, createBackoffStrategy } from '../src/sync-queue.js';

const SOURCE = '3f1c1f3e-8c4e-4d5b-9d0e-0a1b2c3d4e5f';
const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';

const summary = (attempt: number): SyncRunSummary => ({
  runId: `run-${attempt}`,
  sourceId: SOURCE,
  status: 'FAILED',
  complete: false,
  counts: {
    itemsSeen: 0,
    created: 0,
    updated: 0,
    unchanged: 0,
    invalid: 0,
    versions: 0,
    missing: 0,
  },
  errorCode: null,
  attempt,
  durationMs: 0,
  errors: 0,
  errorCodes: {},
  failure: null,
});

/**
 * What the real SyncExecutor decides after a failed attempt (same functions),
 * without a database: retry a transient failure while attempts remain.
 */
function outcomeFor(
  failure: ClassifiedFailure,
  request: ExecuteRequest,
): ExecutionOutcome {
  const attempt = request.attempt ?? 1;
  const base = summary(attempt);
  return shouldRetry(failure, attempt, request.maxAttempts)
    ? { status: 'RETRY', summary: base, failure }
    : {
        status: 'FAILED',
        summary: base,
        failure,
        exhausted: failure.kind === 'TRANSIENT',
        sourceStatus: null,
      };
}

describe('HU-036 Reintentos en BullMQ', () => {
  let connection: Redis;
  let queue: Queue;
  let worker: Worker;
  const delays: number[] = [];
  const attemptsSeen: number[] = [];
  let behaviour: (attempt: number) => ClassifiedFailure | null;

  /** Resolves when the job reaches a final state (not on every failed attempt). */
  const finished = (job: Job) =>
    new Promise<'completed' | 'failed'>((resolve) => {
      worker.on('completed', (done) => {
        if (done.id === job.id) resolve('completed');
      });
      worker.on('failed', (failed, error) => {
        if (failed?.id !== job.id) return;
        const stopped = error.name === 'SyncStopError';
        if (stopped || failed.attemptsMade >= (failed.opts.attempts ?? 1)) {
          resolve('failed');
        }
      });
    });

  beforeAll(() => {
    connection = new Redis(REDIS_URL, { maxRetriesPerRequest: null });
  });
  afterAll(async () => {
    connection.disconnect();
  });

  async function start(
    nextFailure: (attempt: number) => ClassifiedFailure | null,
  ) {
    delays.length = 0;
    attemptsSeen.length = 0;
    behaviour = nextFailure;
    const name = `catalog-retry-${randomUUID()}`;
    queue = new Queue(name, { connection });
    // The real strategy decides the delay (recorded); the test then waits a few
    // milliseconds instead of minutes.
    const real = createBackoffStrategy(() => 0);
    worker = new Worker(
      name,
      async (job) => {
        const { sourceId } = job.data as { sourceId: string };
        return handleCatalogSyncJob(
          { sourceId, reason: 'TEST' },
          {
            importDir: '/unused',
            execute: async (request) => {
              attemptsSeen.push(request.attempt ?? 0);
              const failure = behaviour(request.attempt ?? 0);
              if (!failure) {
                return {
                  status: 'COMPLETED',
                  summary: {
                    ...summary(request.attempt ?? 1),
                    status: 'COMPLETED',
                  },
                } as ExecutionOutcome;
              }
              return outcomeFor(failure, request);
            },
          },
          {
            attempt: job.attemptsMade + 1,
            maxAttempts: job.opts.attempts ?? 1,
          },
        );
      },
      {
        connection,
        settings: {
          backoffStrategy: (attemptsMade, type, error) => {
            delays.push(real(attemptsMade, type, error));
            return 5;
          },
        },
      },
    );
    await worker.waitUntilReady();
    const job = await queue.add(
      CATALOG_SYNC_JOB,
      { sourceId: SOURCE },
      SYNC_JOB_OPTIONS,
    );
    const result = await finished(job);
    const final = await queue.getJob(job.id as string);
    return { result, job: final as Job };
  }

  afterEach(async () => {
    await worker?.close();
    await queue?.obliterate({ force: true });
    await queue?.close();
  });

  it('un error transitorio se reintenta hasta 5 intentos en total, con espera exponencial', async () => {
    const { result, job } = await start(() =>
      classifyHttpStatus(503)!.toFailure(),
    );
    expect(result).toBe('failed');
    expect(attemptsSeen).toEqual([1, 2, 3, 4, 5]);
    expect(job.attemptsMade).toBe(5);
    // 4 waits between 5 attempts: 30s, 60s, 120s, 240s at the lowest random
    // draw, i.e. half of each step.
    expect(delays).toEqual([15_000, 30_000, 60_000, 120_000]);
  });

  it('un 429 espera lo que indica Retry-After antes de cada reintento y no supera los 5 intentos', async () => {
    const { job } = await start(() =>
      classifyHttpStatus(429, 120_000)!.toFailure(),
    );
    expect(attemptsSeen).toHaveLength(5);
    expect(job.attemptsMade).toBe(5);
    expect(delays).toHaveLength(4);
    for (const delay of delays) expect(delay).toBeGreaterThanOrEqual(120_000);
  });

  it('un error permanente no se reintenta: un solo intento y el job falla sin reintentos', async () => {
    const { result, job } = await start(() =>
      classifyHttpStatus(401)!.toFailure(),
    );
    expect(result).toBe('failed');
    expect(attemptsSeen).toEqual([1]);
    expect(delays).toEqual([]);
    expect(job.attemptsMade).toBe(1);
  });

  it('un error desconocido tampoco se reintenta a ciegas', async () => {
    await start(() => classifyError(new TypeError('bug')));
    expect(attemptsSeen).toEqual([1]);
  });

  it('si el error cede, el job termina bien y no sigue reintentando', async () => {
    const { result, job } = await start((attempt) =>
      attempt < 3 ? classifyHttpStatus(502)!.toFailure() : null,
    );
    expect(result).toBe('completed');
    expect(attemptsSeen).toEqual([1, 2, 3]);
    expect(job.attemptsMade).toBe(3);
    expect(delays).toEqual([15_000, 30_000]);
  });

  it('la estrategia del worker real da el mismo resultado que la función de dominio', () => {
    const strategy = createBackoffStrategy(() => 0.5);
    for (const attempt of [1, 2, 3, 4]) {
      expect(strategy(attempt, 'custom', new Error('x'))).toBe(
        backoffDelayMs(attempt, { retryAfterMs: null }, () => 0.5),
      );
    }
  });
});
