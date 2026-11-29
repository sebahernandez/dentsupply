import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api/client';
import { usePolledResource } from './use-polled-resource';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

// `shouldPoll` must be stable, like in the screens.
const running = (data: string) => data === 'PROCESSING';
const always = () => true;
const settle = () => act(() => vi.advanceTimersByTimeAsync(0));
const tickMs = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('usePolledResource', () => {
  it('asks again while the data says it is still running, then stops', async () => {
    const load = vi
      .fn<(signal: AbortSignal) => Promise<string>>()
      .mockResolvedValueOnce('PROCESSING')
      .mockResolvedValueOnce('PROCESSING')
      .mockResolvedValue('READY');
    const shouldPoll = (data: string) => data === 'PROCESSING';
    const { result } = renderHook(() =>
      usePolledResource(load, shouldPoll, 1000),
    );
    await settle();
    expect(result.current.resource).toEqual({
      status: 'ready',
      data: 'PROCESSING',
    });
    await tickMs(1000);
    expect(load).toHaveBeenCalledTimes(2);
    await tickMs(1000);
    expect(result.current.resource).toEqual({ status: 'ready', data: 'READY' });
    await tickMs(10_000);
    expect(load).toHaveBeenCalledTimes(3);
  });

  it('keeps what is on screen when a background refresh fails, and recovers', async () => {
    const load = vi
      .fn<(signal: AbortSignal) => Promise<string>>()
      .mockResolvedValueOnce('PROCESSING')
      .mockRejectedValueOnce(
        new ApiError({ status: 0, code: 'NETWORK_ERROR', message: 'x' }),
      )
      .mockResolvedValue('READY');
    const { result } = renderHook(() => usePolledResource(load, running, 1000));
    await settle();
    await tickMs(1000);
    expect(result.current.refreshFailed).toBe(true);
    expect(result.current.resource).toEqual({
      status: 'ready',
      data: 'PROCESSING',
    });
    await tickMs(1000);
    expect(result.current.refreshFailed).toBe(false);
    expect(result.current.resource).toEqual({ status: 'ready', data: 'READY' });
  });

  it('a 404 replaces the data with an error (the list is gone)', async () => {
    const load = vi
      .fn<(signal: AbortSignal) => Promise<string>>()
      .mockResolvedValueOnce('PROCESSING')
      .mockRejectedValue(
        new ApiError({ status: 404, code: 'NOT_FOUND', message: 'x' }),
      );
    const { result } = renderHook(() => usePolledResource(load, running, 1000));
    await settle();
    await tickMs(1000);
    expect(result.current.resource.status).toBe('error');
  });

  it('stops polling on unmount', async () => {
    const load = vi
      .fn<(signal: AbortSignal) => Promise<string>>()
      .mockResolvedValue('PROCESSING');
    const { unmount } = renderHook(() => usePolledResource(load, always, 1000));
    await settle();
    unmount();
    await tickMs(5000);
    expect(load).toHaveBeenCalledTimes(1);
  });
});
