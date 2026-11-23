import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { InvitationContainer } from '@/features/invitations/invitation-container';

export const metadata: Metadata = { title: 'Invitación a una clínica' };

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <InvitationContainer />
    </Suspense>
  );
}
