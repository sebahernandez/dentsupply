import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { RunContainer } from '@/features/comparison/run-container';

export const metadata: Metadata = { title: 'Comparación' };

export default function Page({
  params,
}: PageProps<'/lists/[listId]/comparisons/[runId]'>) {
  return (
    <Suspense fallback={<PageLoading />}>
      <Route params={params} />
    </Suspense>
  );
}

async function Route({
  params,
}: {
  params: PageProps<'/lists/[listId]/comparisons/[runId]'>['params'];
}) {
  const { listId, runId } = await params;
  return <RunContainer listId={listId} runId={runId} />;
}
