import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { ListsContainer } from '@/features/lists/lists-container';

export const metadata: Metadata = { title: 'Mis listas' };

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <ListsContainer />
    </Suspense>
  );
}
