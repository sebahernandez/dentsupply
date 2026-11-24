'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useSession } from '@/features/session/session-provider';
import { api } from '@/lib/api/endpoints';
import { isApiError } from '@/lib/api/client';
import type { PendingSearch } from '@/lib/api/types';
import { errorMessage } from '@/lib/errors/messages';
import { PendingSearchView } from './pending-search-view';
import { cacheSearch } from './search-cache';
import { buildSearchHref, inputFromSaved, searchKey } from './search-params';

/**
 * Offers the query a visitor could not run before signing up (HU-002), once
 * the account is verified and complete. Accepting runs it (the API records it
 * in the history) and opens the results with that same answer; dismissing
 * deletes it. Nothing here executes on its own.
 */
export function PendingSearchContainer() {
  const { session } = useSession();
  const router = useRouter();
  const userId =
    session.status === 'authenticated' &&
    session.user.emailVerified &&
    session.user.profileComplete &&
    // Only professionals have a pending query (the API refuses suppliers).
    session.user.accountType === 'PROFESSIONAL'
      ? session.user.id
      : null;
  const [offer, setOffer] = useState<{
    userId: string;
    pending: PendingSearch | null;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    api.pendingSearch({ signal: controller.signal }).then(
      ({ pending }) => {
        if (!controller.signal.aborted) setOffer({ userId, pending });
      },
      () => {
        // No offer is better than a broken page: the user can search again.
      },
    );
    return () => controller.abort();
  }, [userId]);

  const pending = offer?.userId === userId ? offer?.pending : null;
  if (!userId || !pending) return null;
  const queryText = pending.queryText;

  async function accept() {
    setBusy(true);
    setError(undefined);
    try {
      const response = await api.acceptPendingSearch();
      const input = inputFromSaved(queryText, pending?.filters ?? {});
      cacheSearch(searchKey(input), response);
      setOffer({ userId: userId as string, pending: null });
      router.push(buildSearchHref(input));
    } catch (failure) {
      if (isApiError(failure) && failure.code === 'PENDING_NOT_FOUND') {
        setOffer({ userId: userId as string, pending: null });
      } else {
        setError(errorMessage(failure));
      }
      setBusy(false);
    }
  }

  async function dismiss() {
    setBusy(true);
    setError(undefined);
    try {
      await api.dismissPendingSearch();
      setOffer({ userId: userId as string, pending: null });
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <PendingSearchView
      queryText={queryText}
      busy={busy}
      error={error}
      onAccept={accept}
      onDismiss={dismiss}
    />
  );
}
