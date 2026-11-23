import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { CompleteProfileContainer } from '@/features/auth/complete-profile-container';

export const metadata: Metadata = { title: 'Completar perfil' };

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <CompleteProfileContainer />
    </Suspense>
  );
}
