'use client';

import { useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import type { AccountType } from '@/lib/api/types';
import { useSession } from './session-provider';

/** Where an account lands when it opens an area of the other account type. */
export function homeFor(accountType: AccountType | null): string {
  return accountType === 'SUPPLIER' ? '/supplier' : '/clinics';
}

/**
 * UX gate by account type: sends an account of the other type to its own
 * home. It only decides where to navigate; the API refuses the other type's
 * requests with 403 ACCOUNT_TYPE_NOT_ALLOWED regardless of this component.
 * Renders below RequireSession, so the session is already authenticated.
 */
export function AccountTypeGate({
  allow,
  children,
}: {
  allow: AccountType;
  children: ReactNode;
}) {
  const { session } = useSession();
  const router = useRouter();
  const type =
    session.status === 'authenticated' ? session.user.accountType : null;
  const allowed = type === allow;

  useEffect(() => {
    if (session.status === 'authenticated' && type !== null && !allowed) {
      router.replace(homeFor(type));
    }
  }, [session.status, type, allowed, router]);

  if (!allowed) return <PageLoading />;
  return <>{children}</>;
}
