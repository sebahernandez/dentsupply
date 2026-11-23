'use client';

import { useEffect, useRef, useState } from 'react';

export type OneShotState =
  | { status: 'working' }
  | { status: 'done' }
  | { status: 'error'; error: unknown };

/**
 * Runs a single-use action exactly once per page load (React strict mode
 * remounts effects in development, and email links can only be consumed once).
 */
export function useOneShot(
  run: () => Promise<unknown>,
  enabled: boolean,
): OneShotState {
  const [state, setState] = useState<OneShotState>({ status: 'working' });
  const started = useRef(false);

  useEffect(() => {
    if (!enabled || started.current) return;
    started.current = true;
    run().then(
      () => setState({ status: 'done' }),
      (error: unknown) => setState({ status: 'error', error }),
    );
  }, [enabled, run]);

  return state;
}
