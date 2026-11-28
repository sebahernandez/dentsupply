import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { SupplierDetailContainer } from '@/features/platform/suppliers-containers';

export const metadata: Metadata = { title: 'Proveedor' };

export default function Page({
  params,
}: PageProps<'/platform/suppliers/[supplierId]'>) {
  return (
    <Suspense fallback={<PageLoading />}>
      <Detail params={params} />
    </Suspense>
  );
}

async function Detail({
  params,
}: {
  params: PageProps<'/platform/suppliers/[supplierId]'>['params'];
}) {
  const { supplierId } = await params;
  return <SupplierDetailContainer supplierId={supplierId} />;
}
