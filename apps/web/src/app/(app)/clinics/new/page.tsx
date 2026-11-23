import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { NewClinicContainer } from '@/features/clinics/clinics-containers';

export const metadata: Metadata = { title: 'Crear clínica' };

export default function Page() {
  return (
    <Suspense fallback={<PageLoading />}>
      <NewClinicContainer />
    </Suspense>
  );
}
