import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { AnalyticsContainer } from '@/features/supplier/analytics-container';

export const metadata: Metadata = { title: 'Analítica' };

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <AnalyticsContainer />
    </Suspense>
  );
}
