import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { ConfirmEmailChangeContainer } from '@/features/auth/token-pages';

export const metadata: Metadata = { title: 'Confirmar nuevo correo' };

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <ConfirmEmailChangeContainer />
    </Suspense>
  );
}
