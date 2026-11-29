import { randomUUID } from 'node:crypto';
import { Queue, Worker, type Job } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TransientIngestionError } from '@dentsupply/ingestion';
import {
  INGESTION_JOB_OPTIONS,
  PROCESS_LIST_JOB,
  SEARCH_VERSION_JOB,
  handleProcessListJob,
  handleSearchVersionJob,
} from '../src/ingestion-jobs.js';

const REDIS_URL = process.env.REDIS_URL ?? 'redis://localhost:6379';
const BACKOFF_MS = 80;

/**
 * HU-017 on the real queue: a transient error is retried with exponential
 * backoff up to 3 attempts in total; a permanent outcome is a normal return
 * (the list ends FAILED) and is never retried.
 */
describe('HU-017 Reintentos del procesamiento en BullMQ', () => {
  let connection: Redis;
  let queue: Queue;
  let worker: Worker;
  const queueName = `ingestion-test-${randomUUID()}`;
  const attempts: { at: number; attempt: number }[] = [];
  let behaviour: (attempt: number) => 'transient' | 'ok' | 'permanent';

  const finished = (job: Job) =>
    new Promise<'completed' | 'failed'>((resolve) => {
      worker.on('completed', (done) => {
        if (done.id === job.id) resolve('completed');
      });
      worker.on('failed', (failed, _err) => {
        if (failed?.id === job.id && failed.attemptsMade >= 3)
          resolve('failed');
      });
    });

  beforeAll(async () => {
    connection = new Redis(REDIS_URL, { maxRetriesPerRequest: null });
    queue = new Queue(queueName, { connection });
    worker = new Worker(
      queueName,
      async (job) => {
        const attempt = job.attemptsMade + 1;
        attempts.push({ at: Date.now(), attempt });
        if (job.name === SEARCH_VERSION_JOB) {
          return handleSearchVersionJob(
            job.data,
            {
              process: () => {
                const kind = behaviour(attempt);
                if (kind === 'transient') {
                  return Promise.reject(
                    new TransientIngestionError('items pending'),
                  );
                }
                return Promise.resolve({
                  status: 'finished' as const,
                  version:
                    kind === 'ok' ? ('DONE' as const) : ('FAILED' as const),
                  done: 0,
                  failed: 0,
                });
              },
            },
            { attempt, maxAttempts: job.opts.attempts ?? 3 },
          );
        }
        return handleProcessListJob(
          job.data,
          {
            process: () => {
              const kind = behaviour(attempt);
              if (kind === 'transient') {
                return Promise.reject(
                  new TransientIngestionError('storage down'),
                );
              }
              return Promise.resolve(
                kind === 'ok'
                  ? {
                      status: 'completed' as const,
                      itemCount: 1,
                      warningCount: 0,
                    }
                  : {
                      status: 'failed' as const,
                      code: 'FILE_CORRUPT' as const,
                      reference: 'LST-TEST',
                    },
              );
            },
          },
          { attempt, maxAttempts: job.opts.attempts ?? 3 },
        );
      },
      { connection, concurrency: 1 },
    );
    await worker.waitUntilReady();
  });
  afterAll(async () => {
    await worker.close();
    await queue.obliterate({ force: true });
    await queue.close();
    connection.disconnect();
  });

  const run = async (jobId: string, name: string = PROCESS_LIST_JOB) => {
    attempts.length = 0;
    const job = await queue.add(
      name,
      { requestId: jobId },
      {
        ...INGESTION_JOB_OPTIONS,
        backoff: { type: 'exponential', delay: BACKOFF_MS },
        jobId,
      },
    );
    return { job, outcome: await finished(job) };
  };

  it('un error transitorio se reintenta con espera exponencial, hasta 3 intentos en total', async () => {
    behaviour = () => 'transient';
    const { outcome } = await run(randomUUID());
    expect(outcome).toBe('failed');
    expect(attempts.map((a) => a.attempt)).toEqual([1, 2, 3]);
    const gap1 = (attempts[1]?.at ?? 0) - (attempts[0]?.at ?? 0);
    const gap2 = (attempts[2]?.at ?? 0) - (attempts[1]?.at ?? 0);
    expect(gap1).toBeGreaterThanOrEqual(BACKOFF_MS - 5);
    expect(gap2).toBeGreaterThanOrEqual(BACKOFF_MS * 2 - 5);
  });

  it('si el segundo intento funciona, ahí termina', async () => {
    behaviour = (attempt) => (attempt < 2 ? 'transient' : 'ok');
    const { outcome } = await run(randomUUID());
    expect(outcome).toBe('completed');
    expect(attempts.map((a) => a.attempt)).toEqual([1, 2]);
  });

  it('un error permanente (la lista queda FAILED) no se reintenta', async () => {
    behaviour = () => 'permanent';
    const { outcome } = await run(randomUUID());
    expect(outcome).toBe('completed');
    expect(attempts).toHaveLength(1);
  });

  it('el mismo id de trabajo no se encola dos veces', async () => {
    behaviour = () => 'ok';
    const id = randomUUID();
    await run(id);
    attempts.length = 0;
    await queue.add(
      PROCESS_LIST_JOB,
      { requestId: id },
      { ...INGESTION_JOB_OPTIONS, jobId: id },
    );
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(attempts).toHaveLength(0);
  });

  it('HU-021: la búsqueda de una versión se reintenta igual (3 intentos, espera exponencial) y se detiene en un resultado final', async () => {
    behaviour = () => 'transient';
    const exhausted = await run(randomUUID(), SEARCH_VERSION_JOB);
    expect(exhausted.outcome).toBe('failed');
    expect(attempts.map((a) => a.attempt)).toEqual([1, 2, 3]);
    expect(
      (attempts[2]?.at ?? 0) - (attempts[1]?.at ?? 0),
    ).toBeGreaterThanOrEqual(BACKOFF_MS * 2 - 5);

    behaviour = (attempt) => (attempt < 2 ? 'transient' : 'ok');
    const recovered = await run(randomUUID(), SEARCH_VERSION_JOB);
    expect(recovered.outcome).toBe('completed');
    expect(attempts.map((a) => a.attempt)).toEqual([1, 2]);

    // El estado final de la versión (incluso FAILED) lo escribe el servicio: no se reintenta.
    behaviour = () => 'permanent';
    await run(randomUUID(), SEARCH_VERSION_JOB);
    expect(attempts).toHaveLength(1);
  });
});
