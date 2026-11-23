import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { VerifyEmailContainer } from '@/features/auth/token-pages';

export const metadata: Metadata = { title: 'Verificar correo' };

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <VerifyEmailContainer />
    </Suspense>
  );
}
