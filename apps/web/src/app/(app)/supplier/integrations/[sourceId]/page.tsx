import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { IntegrationDetailContainer } from '@/features/supplier/integration-detail-container';

export const metadata: Metadata = { title: 'Integración' };

export default function Page({
  params,
}: PageProps<'/supplier/integrations/[sourceId]'>) {
  return (
    <Suspense fallback={<PageLoading />}>
      <Detail params={params} />
    </Suspense>
  );
}

async function Detail({
  params,
}: {
  params: PageProps<'/supplier/integrations/[sourceId]'>['params'];
}) {
  const { sourceId } = await params;
  return <IntegrationDetailContainer sourceId={sourceId} />;
}
