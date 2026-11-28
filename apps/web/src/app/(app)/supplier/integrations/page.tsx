import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { IntegrationsContainer } from '@/features/supplier/panel-containers';

export const metadata: Metadata = { title: 'Integraciones' };

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <IntegrationsContainer />
    </Suspense>
  );
}
