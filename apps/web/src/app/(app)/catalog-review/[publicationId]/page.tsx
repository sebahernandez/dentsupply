import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { DetailContainer } from '@/features/catalog-review/detail-container';

export const metadata: Metadata = { title: 'Detalle de publicación' };

export default function Page({
  params,
}: PageProps<'/catalog-review/[publicationId]'>) {
  return (
    <Suspense fallback={<PageLoading />}>
      <DetailRoute params={params} />
    </Suspense>
  );
}

async function DetailRoute({
  params,
}: {
  params: PageProps<'/catalog-review/[publicationId]'>['params'];
}) {
  const { publicationId } = await params;
  return <DetailContainer publicationId={publicationId} />;
}
