import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { ForgotPasswordContainer } from '@/features/auth/token-pages';

export const metadata: Metadata = { title: 'Recuperar contraseña' };

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <ForgotPasswordContainer />
    </Suspense>
  );
}
