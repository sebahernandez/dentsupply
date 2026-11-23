'use client';

import { useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { errorMessage } from '@/lib/errors/messages';
import { withNext } from '@/lib/safe-redirect';
import { useSession } from './session-provider';

/**
 * UX gate: sends anonymous visitors to sign-in and accounts without a
 * specialty to complete-profile. It only decides where to navigate; every
 * API call is authorized again by the API.
 */
export function RequireSession({
  children,
  allowIncomplete = false,
}: {
  children: ReactNode;
  allowIncomplete?: boolean;
}) {
  const { session, refresh } = useSession();
  const router = useRouter();

  const incomplete =
    session.status === 'authenticated' && !session.user.profileComplete;

  useEffect(() => {
    const here = window.location.pathname + window.location.search;
    if (session.status === 'signed_out') {
      router.replace('/sign-in');
    } else if (session.status === 'anonymous') {
      router.replace(withNext('/sign-in', here));
    } else if (incomplete && !allowIncomplete) {
      router.replace(withNext('/complete-profile', here));
    }
  }, [session.status, incomplete, allowIncomplete, router]);

  if (session.status === 'error') {
    return (
      <PageError message={errorMessage(session.error)} onRetry={refresh} />
    );
  }
  if (session.status !== 'authenticated' || (incomplete && !allowIncomplete)) {
    return <PageLoading />;
  }
  return <>{children}</>;
}
