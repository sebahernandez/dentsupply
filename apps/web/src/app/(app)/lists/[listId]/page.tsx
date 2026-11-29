import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { ListDetailContainer } from '@/features/lists/list-detail-container';

export const metadata: Metadata = { title: 'Lista' };

export default function Page({ params }: PageProps<'/lists/[listId]'>) {
  return (
    <Suspense fallback={<PageLoading />}>
      <ListRoute params={params} />
    </Suspense>
  );
}

async function ListRoute({
  params,
}: {
  params: PageProps<'/lists/[listId]'>['params'];
}) {
  const { listId } = await params;
  return <ListDetailContainer listId={listId} />;
}
