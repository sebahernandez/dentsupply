'use client';

import type { Profile } from '@/lib/api/types';
import { useSession } from './session-provider';

/** Only valid below `RequireSession`, which renders children once signed in. */
export function useAuthenticatedUser(): Profile {
  const { session } = useSession();
  if (session.status !== 'authenticated') {
    throw new Error('useAuthenticatedUser requires an authenticated session');
  }
  return session.user;
}
