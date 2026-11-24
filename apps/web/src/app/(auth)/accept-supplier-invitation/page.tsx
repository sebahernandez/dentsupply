import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { SupplierInvitationContainer } from '@/features/supplier-invitations/supplier-invitation-container';

export const metadata: Metadata = { title: 'Invitación a un proveedor' };

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <SupplierInvitationContainer />
    </Suspense>
  );
}
