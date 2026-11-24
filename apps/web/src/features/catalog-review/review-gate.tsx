'use client';

import type { ReactNode } from 'react';
import { NotFoundView } from '@/components/layout/not-found-view';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { useCapabilities } from '@/features/session/capabilities-provider';
import { errorMessage } from '@/lib/errors/messages';

/**
 * Shows the review screens only to catalog reviewers. Everyone else sees the
 * generic not-found page, exactly like a route that does not exist (the API
 * also answers 404 to them, so the feature is never revealed).
 */
export function ReviewGate({ children }: { children: ReactNode }) {
  const { state, reload } = useCapabilities();
  if (state.status === 'loading') return <PageLoading />;
  if (state.status === 'error') {
    return <PageError message={errorMessage(state.error)} onRetry={reload} />;
  }
  if (!state.capabilities.catalogReview) return <NotFoundView />;
  return <>{children}</>;
}
