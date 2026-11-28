import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { SubscriptionContainer } from '@/features/supplier/panel-containers';

export const metadata: Metadata = { title: 'Suscripción' };

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <SubscriptionContainer />
    </Suspense>
  );
}
