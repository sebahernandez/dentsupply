import { describe, expect, it, vi } from 'vitest';
import {
  INGESTION_JOB_OPTIONS,
  PROCESS_LIST_JOB,
  SEARCH_VERSION_JOB,
  drainVersionSearches,
  handleSearchVersionJob,
  drainListRequests,
  handleIngestionSweepJob,
  handleProcessListJob,
} from './ingestion-jobs.js';

describe('HU-017 opciones del trabajo de procesamiento', () => {
  it('3 intentos en total con espera exponencial', () => {
    expect(INGESTION_JOB_OPTIONS.attempts).toBe(3);
    expect(INGESTION_JOB_OPTIONS.backoff.type).toBe('exponential');
    expect(INGESTION_JOB_OPTIONS.backoff.delay).toBeGreaterThan(0);
  });
});

describe('drainListRequests', () => {
  it('encola cada solicitud con su id como id del trabajo (idempotente)', async () => {
    const add = vi.fn().mockResolvedValue(undefined);
    const outbox = {
      drain: async (
        enqueue: (r: { id: string; listId: string }) => Promise<void>,
      ) => {
        await enqueue({ id: 'req-1', listId: 'list-1' });
        await enqueue({ id: 'req-2', listId: 'list-2' });
        return 2;
      },
    };
    expect(await drainListRequests(outbox, { add })).toBe(2);
    expect(add).toHaveBeenCalledWith(
      PROCESS_LIST_JOB,
      { requestId: 'req-1' },
      expect.objectContaining({ jobId: 'req-1', attempts: 3 }),
    );
    expect(add).toHaveBeenCalledTimes(2);
  });
});

describe('handleProcessListJob', () => {
  it('delega en el servicio con el número de intento', async () => {
    const process = vi.fn().mockResolvedValue({ status: 'skipped' });
    const result = await handleProcessListJob(
      { requestId: 'r1' },
      { process },
      { attempt: 2, maxAttempts: 3 },
    );
    expect(result).toEqual({ status: 'skipped' });
    expect(process).toHaveBeenCalledWith('r1', { attempt: 2, maxAttempts: 3 });
  });

  it('un error transitorio se propaga para que la cola reintente', async () => {
    const process = vi.fn().mockRejectedValue(new Error('storage down'));
    await expect(
      handleProcessListJob(
        { requestId: 'r1' },
        { process },
        { attempt: 1, maxAttempts: 3 },
      ),
    ).rejects.toThrow('storage down');
  });
});

describe('handleIngestionSweepJob', () => {
  it('barre con la hora actual', async () => {
    const sweep = vi.fn().mockResolvedValue({ timedOut: 1, filesDeleted: 0 });
    const now = new Date('2026-11-27T12:00:00Z');
    expect(await handleIngestionSweepJob({ sweep, now: () => now })).toEqual({
      timedOut: 1,
      filesDeleted: 0,
    });
    expect(sweep).toHaveBeenCalledWith(now);
  });
});

describe('HU-021 búsqueda de ofertas de una versión', () => {
  it('encola cada solicitud con su id como id del trabajo y la misma política de reintentos', async () => {
    const add = vi.fn().mockResolvedValue(undefined);
    const outbox = {
      drain: async (
        enqueue: (r: { id: string; versionId: string }) => Promise<void>,
      ) => {
        await enqueue({ id: 'sr-1', versionId: 'v-1' });
        return 1;
      },
    };
    expect(await drainVersionSearches(outbox, { add })).toBe(1);
    expect(add).toHaveBeenCalledWith(
      SEARCH_VERSION_JOB,
      { requestId: 'sr-1' },
      expect.objectContaining({
        jobId: 'sr-1',
        attempts: INGESTION_JOB_OPTIONS.attempts,
        backoff: INGESTION_JOB_OPTIONS.backoff,
      }),
    );
  });

  it('delega en el servicio con el número de intento y propaga el error transitorio', async () => {
    const ok = vi.fn().mockResolvedValue({ status: 'skipped' });
    await handleSearchVersionJob(
      { requestId: 'r' },
      { process: ok },
      { attempt: 2, maxAttempts: 3 },
    );
    expect(ok).toHaveBeenCalledWith('r', { attempt: 2, maxAttempts: 3 });
    const bad = vi.fn().mockRejectedValue(new Error('incomplete'));
    await expect(
      handleSearchVersionJob(
        { requestId: 'r' },
        { process: bad },
        { attempt: 1, maxAttempts: 3 },
      ),
    ).rejects.toThrow('incomplete');
  });
});
