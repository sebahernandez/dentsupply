import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { ClinicsContainer } from '@/features/clinics/clinics-containers';

export const metadata: Metadata = { title: 'Mis clínicas' };

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <ClinicsContainer />
    </Suspense>
  );
}
