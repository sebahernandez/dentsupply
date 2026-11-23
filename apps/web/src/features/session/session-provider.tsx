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
import { SESSION_EXPIRED_EVENT, isApiError } from '@/lib/api/client';
import type { Profile } from '@/lib/api/types';

export type SessionState =
  | { status: 'loading' }
  | { status: 'anonymous' }
  /** The user just chose to sign out in this tab. */
  | { status: 'signed_out' }
  | { status: 'authenticated'; user: Profile }
  | { status: 'error'; error: unknown };

interface SessionContextValue {
  session: SessionState;
  /** Re-reads GET /me (the API is the only authority on who is signed in). */
  refresh: () => void;
  /** Replaces the cached profile after an edit. */
  setUser: (user: Profile) => void;
  signOut: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<SessionState>({ status: 'loading' });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api.me({ signal: controller.signal }).then(
      ({ user }) => {
        if (!controller.signal.aborted) {
          setSession({ status: 'authenticated', user });
        }
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setSession(
          isApiError(error) && error.status === 401
            ? { status: 'anonymous' }
            : { status: 'error', error },
        );
      },
    );
    return () => controller.abort();
  }, [version]);

  const refresh = useCallback(() => setVersion((value) => value + 1), []);

  // Any 401 elsewhere means the session ended (revoked, expired, password
  // reset): re-ask the API who we are so the gate can react.
  useEffect(() => {
    window.addEventListener(SESSION_EXPIRED_EVENT, refresh);
    return () => window.removeEventListener(SESSION_EXPIRED_EVENT, refresh);
  }, [refresh]);
  const setUser = useCallback(
    (user: Profile) => setSession({ status: 'authenticated', user }),
    [],
  );
  const signOut = useCallback(async () => {
    try {
      await api.logout();
    } finally {
      setSession({ status: 'signed_out' });
    }
  }, []);

  const value = useMemo(
    () => ({ session, refresh, setUser, signOut }),
    [session, refresh, setUser, signOut],
  );
  return <SessionContext value={value}>{children}</SessionContext>;
}

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used inside SessionProvider');
  return value;
}
