import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { SignInContainer } from '@/features/auth/sign-in-container';

export const metadata: Metadata = { title: 'Iniciar sesión' };

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <SignInContainer />
    </Suspense>
  );
}
