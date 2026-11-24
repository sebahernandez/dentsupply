import { describe, expect, it, vi } from 'vitest';
import type { PendingSyncRequest } from '@dentsupply/catalog';
import { drainSyncRequests, type JobQueue } from './sync-request-queue.js';

const REQUEST: PendingSyncRequest = {
  id: '8c5a1d2e-0f4b-4c6d-9a7e-1b2c3d4e5f60',
  sourceId: '3f1c1f3e-8c4e-4d5b-9d0e-0a1b2c3d4e5f',
  reason: 'SUBSCRIPTION_REACTIVATED',
};

describe('drainSyncRequests (reconciliación completa tras la reactivación)', () => {
  it('encola un job catalog.sync-run por solicitud, con el id de la solicitud como id del job', async () => {
    const add = vi.fn().mockResolvedValue(undefined);
    const queue: JobQueue = { add };
    const outbox = {
      drain: vi.fn(
        async (enqueue: (r: PendingSyncRequest) => Promise<void>) => {
          await enqueue(REQUEST);
          return 1;
        },
      ),
    };
    const now = new Date('2026-12-01T00:00:00Z');

    expect(await drainSyncRequests(outbox, queue, now)).toBe(1);

    expect(outbox.drain).toHaveBeenCalledWith(expect.any(Function), now);
    expect(add).toHaveBeenCalledWith(
      'catalog.sync-run',
      {
        sourceId: REQUEST.sourceId,
        reason: 'SUBSCRIPTION_REACTIVATED',
        requestId: REQUEST.id,
      },
      expect.objectContaining({
        jobId: REQUEST.id,
        attempts: 5,
        backoff: { type: 'custom' },
      }),
    );
  });

  it('si la cola falla, la solicitud no se da por entregada', async () => {
    const queue: JobQueue = {
      add: vi.fn().mockRejectedValue(new Error('redis down')),
    };
    const outbox = {
      drain: async (enqueue: (r: PendingSyncRequest) => Promise<void>) => {
        await enqueue(REQUEST);
        return 1;
      },
    };
    await expect(drainSyncRequests(outbox, queue)).rejects.toThrow(
      'redis down',
    );
  });
});
