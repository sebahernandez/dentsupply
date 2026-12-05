import { describe, expect, it, vi } from 'vitest';
import {
  ANALYTICS_CLOSE_EVERY_MS,
  handleAnalyticsCloseJob,
} from './analytics-job.js';

describe('handleAnalyticsCloseJob (cierre semanal de analítica)', () => {
  it('cierra con la hora actual y devuelve solo conteos', async () => {
    const now = new Date('2026-12-07T12:00:00.000Z');
    const closeFinishedWeeks = vi.fn().mockResolvedValue({
      weeksClosed: ['2026-11-30'],
      publicationRows: 4,
      supplierRows: 1,
    });
    const out = await handleAnalyticsCloseJob({
      closeFinishedWeeks,
      now: () => now,
    });
    expect(closeFinishedWeeks).toHaveBeenCalledWith(now);
    expect(out).toEqual({
      weeksClosed: ['2026-11-30'],
      publicationRows: 4,
      supplierRows: 1,
    });
  });

  it('un fallo falla el job para que el siguiente tick reintente', async () => {
    const closeFinishedWeeks = vi.fn().mockRejectedValue(new Error('redis'));
    await expect(
      handleAnalyticsCloseJob({ closeFinishedWeeks }),
    ).rejects.toThrow('redis');
  });

  it('corre cada hora', () => {
    expect(ANALYTICS_CLOSE_EVERY_MS).toBe(3_600_000);
  });
});
