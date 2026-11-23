import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { ProfileContainer } from '@/features/profile/profile-container';

export const metadata: Metadata = { title: 'Mi perfil' };

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <ProfileContainer />
    </Suspense>
  );
}
