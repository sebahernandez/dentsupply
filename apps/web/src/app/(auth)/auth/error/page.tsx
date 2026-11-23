import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { AuthErrorContainer } from '@/features/auth/auth-error-page';

export const metadata: Metadata = { title: 'Error de ingreso' };

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <AuthErrorContainer />
    </Suspense>
  );
}
