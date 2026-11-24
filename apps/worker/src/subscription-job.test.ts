import { describe, expect, it, vi } from 'vitest';
import type { SweepResult } from '@dentsupply/catalog';
import {
  SUBSCRIPTION_SWEEP_EVERY_MS,
  handleSubscriptionSweepJob,
} from './subscription-job.js';

const result = (overrides: Partial<SweepResult> = {}): SweepResult => ({
  suppliersChecked: 3,
  suspended: 1,
  reactivated: 0,
  remindersSent: 2,
  ...overrides,
});

describe('handleSubscriptionSweepJob (vencimiento y avisos)', () => {
  it('barre con la hora actual, encola las reconciliaciones y devuelve solo conteos', async () => {
    const now = new Date('2026-12-01T15:00:00.000Z');
    const sweep = vi.fn().mockResolvedValue(result());
    const drainSyncRequests = vi.fn().mockResolvedValue(2);

    const out = await handleSubscriptionSweepJob({
      sweep,
      drainSyncRequests,
      now: () => now,
    });

    expect(sweep).toHaveBeenCalledWith(now);
    expect(out).toEqual({ ...result(), syncRequestsEnqueued: 2 });
  });

  it('el barrido va primero: lo que pide una reactivación sale en el mismo tick', async () => {
    const order: string[] = [];
    await handleSubscriptionSweepJob({
      sweep: async () => {
        order.push('sweep');
        return result({ reactivated: 1 });
      },
      drainSyncRequests: async () => {
        order.push('drain');
        return 1;
      },
    });
    expect(order).toEqual(['sweep', 'drain']);
  });

  it('usa el reloj del sistema por defecto', async () => {
    const sweep = vi.fn().mockResolvedValue(result());
    const before = Date.now();
    await handleSubscriptionSweepJob({
      sweep,
      drainSyncRequests: async () => 0,
    });
    const used = sweep.mock.calls[0]?.[0] as Date;
    expect(used.getTime()).toBeGreaterThanOrEqual(before);
  });

  it('si el barrido falla, igual se encolan las reconciliaciones y el job falla para reintentarse', async () => {
    const drainSyncRequests = vi.fn().mockResolvedValue(1);
    await expect(
      handleSubscriptionSweepJob({
        sweep: async () => {
          throw new Error('db down');
        },
        drainSyncRequests,
      }),
    ).rejects.toThrow('db down');
    expect(drainSyncRequests).toHaveBeenCalledOnce();
  });

  it('si encolar falla, el job falla', async () => {
    await expect(
      handleSubscriptionSweepJob({
        sweep: async () => result(),
        drainSyncRequests: async () => {
          throw new Error('redis down');
        },
      }),
    ).rejects.toThrow('redis down');
  });

  it('se programa cada minuto', () => {
    expect(SUBSCRIPTION_SWEEP_EVERY_MS).toBe(60_000);
  });
});
