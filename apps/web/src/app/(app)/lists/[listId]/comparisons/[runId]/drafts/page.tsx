import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { DraftsContainer } from '@/features/comparison/drafts-container';

export const metadata: Metadata = { title: 'Solicitudes de cotización' };

export default function Page({
  params,
}: PageProps<'/lists/[listId]/comparisons/[runId]/drafts'>) {
  return (
    <Suspense fallback={<PageLoading />}>
      <Route params={params} />
    </Suspense>
  );
}

async function Route({
  params,
}: {
  params: PageProps<'/lists/[listId]/comparisons/[runId]/drafts'>['params'];
}) {
  const { listId, runId } = await params;
  return <DraftsContainer listId={listId} runId={runId} />;
}
