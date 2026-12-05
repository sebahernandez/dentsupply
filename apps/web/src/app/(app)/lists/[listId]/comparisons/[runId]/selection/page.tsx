import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { SelectionContainer } from '@/features/comparison/selection-container';

export const metadata: Metadata = { title: 'Selección' };

export default function Page({
  params,
}: PageProps<'/lists/[listId]/comparisons/[runId]/selection'>) {
  return (
    <Suspense fallback={<PageLoading />}>
      <Route params={params} />
    </Suspense>
  );
}

async function Route({
  params,
}: {
  params: PageProps<'/lists/[listId]/comparisons/[runId]/selection'>['params'];
}) {
  const { listId, runId } = await params;
  return <SelectionContainer listId={listId} runId={runId} />;
}
