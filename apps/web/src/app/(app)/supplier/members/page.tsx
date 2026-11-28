import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { MembersContainer } from '@/features/supplier/panel-containers';

export const metadata: Metadata = { title: 'Miembros' };

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <MembersContainer />
    </Suspense>
  );
}
