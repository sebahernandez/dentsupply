import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { SignUpContainer } from '@/features/auth/sign-up-container';

export const metadata: Metadata = { title: 'Crear cuenta' };

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <SignUpContainer />
    </Suspense>
  );
}
