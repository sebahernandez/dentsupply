import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { InvitationsContainer } from '@/features/supplier/panel-containers';

export const metadata: Metadata = { title: 'Invitaciones' };

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <InvitationsContainer />
    </Suspense>
  );
}
