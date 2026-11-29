import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { VersionContainer } from '@/features/lists/version-container';

export const metadata: Metadata = { title: 'Versión de la lista' };

export default function Page({
  params,
}: PageProps<'/lists/[listId]/versions/[number]'>) {
  return (
    <Suspense fallback={<PageLoading />}>
      <VersionRoute params={params} />
    </Suspense>
  );
}

async function VersionRoute({
  params,
}: {
  params: PageProps<'/lists/[listId]/versions/[number]'>['params'];
}) {
  const { listId, number } = await params;
  if (!/^[1-9]\d{0,5}$/.test(number)) notFound();
  return <VersionContainer listId={listId} number={Number(number)} />;
}
