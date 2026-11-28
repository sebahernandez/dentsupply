import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { SourceDetailContainer } from '@/features/platform/sources-containers';

export const metadata: Metadata = { title: 'Fuente' };

export default function Page({
  params,
}: PageProps<'/platform/sources/[sourceId]'>) {
  return (
    <Suspense fallback={<PageLoading />}>
      <Detail params={params} />
    </Suspense>
  );
}

async function Detail({
  params,
}: {
  params: PageProps<'/platform/sources/[sourceId]'>['params'];
}) {
  const { sourceId } = await params;
  return <SourceDetailContainer sourceId={sourceId} />;
}
