import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { SupplierAuditContainer } from '@/features/supplier/audit-container';

export const metadata: Metadata = { title: 'Auditoría' };

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <SupplierAuditContainer />
    </Suspense>
  );
}
