import { describe, expect, it, vi } from 'vitest';
import type { ExecutionOutcome } from '@dentsupply/catalog';
import {
  SHOPIFY_REFRESH_JOB,
  drainShopifyRefreshes,
  handleDrainOutboxesJob,
  handleShopifyRefreshJob,
} from './shopify-refresh-job.js';
import { SyncRetryError, SyncStopError } from './sync-queue.js';

const IDS = {
  requestId: '3f1c1f3e-8c4e-4d5b-9d0e-0a1b2c3d4e5f',
  sourceId: '9a1c1f3e-8c4e-4d5b-9d0e-0a1b2c3d4e5f',
};
const summary = {
  runId: 'run-1',
  sourceId: IDS.sourceId,
  status: 'COMPLETED' as const,
  complete: false,
  counts: {
    itemsSeen: 1,
    created: 0,
    updated: 1,
    unchanged: 0,
    invalid: 0,
    versions: 1,
    missing: 0,
  },
  errorCode: null,
  attempt: 1,
  durationMs: 1,
  errors: 0,
  errorCodes: {},
  failure: null,
};
const failure = {
  code: 'HTTP_503',
  kind: 'TRANSIENT' as const,
  reason: null,
  retryAfterMs: null,
  httpStatus: 503,
};

describe('handleShopifyRefreshJob', () => {
  it('un refresco completado dispara el matching de la fuente', async () => {
    const runMatch = vi.fn();
    const outcome: ExecutionOutcome = { status: 'COMPLETED', summary };
    const result = await handleShopifyRefreshJob(IDS, {
      refresh: async () => outcome,
      runMatch,
    });
    expect(result).toBe(outcome);
    expect(runMatch).toHaveBeenCalledWith(IDS.sourceId);
  });

  it('una fuente que ya no está activa se omite sin matching', async () => {
    const runMatch = vi.fn();
    const result = await handleShopifyRefreshJob(IDS, {
      refresh: async () => ({ status: 'SKIPPED', reason: 'SOURCE_NOT_ACTIVE' }),
      runMatch,
    });
    expect(result).toEqual({ status: 'SKIPPED', reason: 'SOURCE_NOT_ACTIVE' });
    expect(runMatch).not.toHaveBeenCalled();
  });

  it('un fallo transitorio se reintenta y uno permanente se detiene', async () => {
    await expect(
      handleShopifyRefreshJob(IDS, {
        refresh: async () => ({ status: 'RETRY', summary, failure }),
      }),
    ).rejects.toBeInstanceOf(SyncRetryError);
    await expect(
      handleShopifyRefreshJob(IDS, {
        refresh: async () => ({
          status: 'FAILED',
          summary,
          failure: { ...failure, kind: 'PERMANENT', reason: 'AUTH_REJECTED' },
          exhausted: false,
          sourceStatus: 'REVOKED',
        }),
      }),
    ).rejects.toBeInstanceOf(SyncStopError);
  });

  it('rechaza una carga inválida', async () => {
    await expect(
      handleShopifyRefreshJob({ requestId: 'no-uuid' }, { refresh: vi.fn() }),
    ).rejects.toThrow();
  });
});

describe('outbox de refrescos', () => {
  it('encola cada solicitud con su id como id de trabajo (idempotente)', async () => {
    const added: unknown[][] = [];
    const queue = {
      add: async (...args: unknown[]) => {
        added.push(args);
      },
    };
    const outbox = {
      drain: async (
        enqueue: (r: { id: string; sourceId: string }) => Promise<void>,
      ) => {
        await enqueue({ id: IDS.requestId, sourceId: IDS.sourceId });
        return 1;
      },
    };
    expect(await drainShopifyRefreshes(outbox, queue)).toBe(1);
    expect(added[0]?.[0]).toBe(SHOPIFY_REFRESH_JOB);
    expect(added[0]?.[1]).toEqual(IDS);
    expect(added[0]?.[2]).toMatchObject({ jobId: IDS.requestId, attempts: 5 });
  });

  it('el trabajo de vaciado reparte ambas colas', async () => {
    expect(
      await handleDrainOutboxesJob({
        drainSyncRequests: async () => 2,
        drainRefreshes: async () => 3,
      }),
    ).toEqual({ syncs: 2, refreshes: 3 });
  });
});
