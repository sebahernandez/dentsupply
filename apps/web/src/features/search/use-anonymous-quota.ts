'use client';

import { useEffect, useState } from 'react';
import { useSession } from '@/features/session/session-provider';
import { api } from '@/lib/api/endpoints';
import type { SearchQuota } from '@/lib/api/types';

/**
 * Remaining free searches of an anonymous visitor (HU-001). Read from
 * GET /search/quota, which never consumes, and refreshed with every search
 * answer through `update`. Signed-in users have no quota.
 */
export function useAnonymousQuota(): {
  quota: SearchQuota | null;
  update: (quota: SearchQuota | null) => void;
} {
  const { session } = useSession();
  const anonymous = session.status === 'anonymous';
  const [quota, setQuota] = useState<SearchQuota | null>(null);

  useEffect(() => {
    if (!anonymous) return;
    const controller = new AbortController();
    api.searchQuota({ signal: controller.signal }).then(
      (answer) => {
        if (!controller.signal.aborted) setQuota(answer.quota);
      },
      () => {
        // The indicator is a courtesy: without it the search still works.
      },
    );
    return () => controller.abort();
  }, [anonymous]);

  return { quota: anonymous ? quota : null, update: setQuota };
}
