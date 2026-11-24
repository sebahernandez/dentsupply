import { describe, expect, it, vi } from 'vitest';
import {
  SEARCH_CLEANUP_EVERY_MS,
  handleSearchCleanupJob,
} from './search-cleanup-job.js';

describe('handleSearchCleanupJob', () => {
  it('ejecuta la limpieza con la hora actual y devuelve solo conteos', async () => {
    const now = new Date('2026-11-24T12:00:00.000Z');
    const cleanup = vi
      .fn()
      .mockResolvedValue({ ipHashesDeleted: 3, pendingDeleted: 2 });
    const result = await handleSearchCleanupJob({ cleanup, now: () => now });
    expect(cleanup).toHaveBeenCalledWith(now);
    expect(result).toEqual({ ipHashesDeleted: 3, pendingDeleted: 2 });
  });

  it('usa el reloj del sistema por defecto', async () => {
    const cleanup = vi
      .fn()
      .mockResolvedValue({ ipHashesDeleted: 0, pendingDeleted: 0 });
    const before = Date.now();
    await handleSearchCleanupJob({ cleanup });
    const used = cleanup.mock.calls[0]?.[0] as Date;
    expect(used.getTime()).toBeGreaterThanOrEqual(before);
  });

  it('un fallo de la limpieza hace fallar el job para que se reintente', async () => {
    const cleanup = vi.fn().mockRejectedValue(new Error('db down'));
    await expect(handleSearchCleanupJob({ cleanup })).rejects.toThrow(
      'db down',
    );
  });

  it('se programa cada hora', () => {
    expect(SEARCH_CLEANUP_EVERY_MS).toBe(3_600_000);
  });
});
