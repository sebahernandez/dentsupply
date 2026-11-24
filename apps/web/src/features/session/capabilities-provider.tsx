'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { api } from '@/lib/api/endpoints';
import type { Capabilities } from '@/lib/api/types';
import { useSession } from './session-provider';

export type CapabilitiesState =
  | { status: 'loading' }
  | { status: 'ready'; capabilities: Capabilities }
  | { status: 'error'; error: unknown };

interface CapabilitiesContextValue {
  state: CapabilitiesState;
  reload: () => void;
}

const CapabilitiesContext = createContext<CapabilitiesContextValue | null>(
  null,
);

/**
 * What the signed-in user may use. A UX hint only (which links to show): the
 * API authorizes every staff route again and answers 404 to everyone else.
 */
export function CapabilitiesProvider({ children }: { children: ReactNode }) {
  const { session } = useSession();
  const userId =
    session.status === 'authenticated' && session.user.profileComplete
      ? session.user.id
      : null;
  const [state, setState] = useState<CapabilitiesState>({ status: 'loading' });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    api.capabilities({ signal: controller.signal }).then(
      (capabilities) => {
        if (!controller.signal.aborted) {
          setState({ status: 'ready', capabilities });
        }
      },
      (error: unknown) => {
        if (!controller.signal.aborted) setState({ status: 'error', error });
      },
    );
    return () => {
      controller.abort();
      setState({ status: 'loading' });
    };
  }, [userId, version]);

  const reload = useCallback(() => setVersion((value) => value + 1), []);
  const value = useMemo(() => ({ state, reload }), [state, reload]);
  return <CapabilitiesContext value={value}>{children}</CapabilitiesContext>;
}

export function useCapabilities(): CapabilitiesContextValue {
  const value = useContext(CapabilitiesContext);
  if (!value) {
    throw new Error('useCapabilities must be used inside CapabilitiesProvider');
  }
  return value;
}
