import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { HistoryContainer } from '@/features/comparison/history-container';

export const metadata: Metadata = { title: 'Comparaciones de la lista' };

export default function Page({
  params,
}: PageProps<'/lists/[listId]/comparisons'>) {
  return (
    <Suspense fallback={<PageLoading />}>
      <HistoryRoute params={params} />
    </Suspense>
  );
}

async function HistoryRoute({
  params,
}: {
  params: PageProps<'/lists/[listId]/comparisons'>['params'];
}) {
  const { listId } = await params;
  return <HistoryContainer listId={listId} />;
}
