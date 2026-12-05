import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { CatalogContainer } from '@/features/supplier/catalog-container';

export const metadata: Metadata = { title: 'Catálogo propio' };

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <CatalogContainer />
    </Suspense>
  );
}
