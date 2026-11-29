'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { isApiError } from '@/lib/api/client';
import type { Resource } from './use-resource';

export const POLL_INTERVAL_MS = 2000;

/**
 * Like `useResource`, but it asks again every `intervalMs` while
 * `shouldPoll(data)` holds (a background job is still running). A failed
 * background refresh keeps what is on screen and raises `refreshFailed`
 * instead of replacing the data with an error; a 404 does replace it (the
 * thing is gone). `load` and `shouldPoll` must be stable.
 */
export function usePolledResource<T>(
  load: (signal: AbortSignal) => Promise<T>,
  shouldPoll: (data: T) => boolean,
  intervalMs: number = POLL_INTERVAL_MS,
): {
  resource: Resource<T>;
  refreshFailed: boolean;
  reload: () => void;
  /** Shows `data` now (an action's answer) and refetches in the background. */
  setData: (data: T) => void;
  /** Replaces the data on screen without refetching. */
  patchData: (update: (data: T) => T) => void;
} {
  const [resource, setResource] = useState<Resource<T>>({ status: 'loading' });
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [tick, setTick] = useState(0);
  const hasData = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const again = () => {
      timer = setTimeout(() => setTick((value) => value + 1), intervalMs);
    };
    load(controller.signal).then(
      (data) => {
        if (controller.signal.aborted) return;
        hasData.current = true;
        setResource({ status: 'ready', data });
        setRefreshFailed(false);
        if (shouldPoll(data)) again();
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        const gone = isApiError(error) && error.status === 404;
        if (hasData.current && !gone) {
          setRefreshFailed(true);
          again();
          return;
        }
        setResource({ status: 'error', error });
      },
    );
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [load, shouldPoll, intervalMs, tick]);

  const reload = useCallback(() => setTick((value) => value + 1), []);
  const setData = useCallback((data: T) => {
    hasData.current = true;
    setResource({ status: 'ready', data });
    setTick((value) => value + 1);
  }, []);
  const patchData = useCallback((update: (data: T) => T) => {
    setResource((current) =>
      current.status === 'ready'
        ? { status: 'ready', data: update(current.data) }
        : current,
    );
  }, []);

  return { resource, refreshFailed, reload, setData, patchData };
}
