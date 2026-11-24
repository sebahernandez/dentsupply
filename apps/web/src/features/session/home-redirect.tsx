'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { useSession } from './session-provider';

/** Signed-in visitors skip the landing page (UX only; the API gates data). */
export function HomeRedirect() {
  const { session } = useSession();
  const router = useRouter();
  const target =
    session.status === 'authenticated'
      ? session.user.profileComplete
        ? session.user.accountType === 'SUPPLIER'
          ? '/supplier'
          : '/clinics'
        : '/complete-profile'
      : null;

  useEffect(() => {
    if (target) router.replace(target);
  }, [target, router]);

  return null;
}
