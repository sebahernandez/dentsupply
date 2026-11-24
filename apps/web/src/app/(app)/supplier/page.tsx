import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { SupplierContainer } from '@/features/supplier/supplier-container';

export const metadata: Metadata = { title: 'Proveedor' };

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <SupplierContainer />
    </Suspense>
  );
}
