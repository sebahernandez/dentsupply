import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { ResetPasswordContainer } from '@/features/auth/token-pages';

export const metadata: Metadata = { title: 'Definir contraseña' };

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <ResetPasswordContainer />
    </Suspense>
  );
}
