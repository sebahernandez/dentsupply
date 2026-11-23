import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { EditClinicContainer } from '@/features/clinics/clinics-containers';

export const metadata: Metadata = { title: 'Editar clínica' };

export default function Page({
  params,
}: PageProps<'/clinics/[clinicId]/edit'>) {
  return (
    <Suspense fallback={<PageLoading />}>
      <EditRoute params={params} />
    </Suspense>
  );
}

async function EditRoute({
  params,
}: {
  params: PageProps<'/clinics/[clinicId]/edit'>['params'];
}) {
  const { clinicId } = await params;
  return <EditClinicContainer clinicId={clinicId} />;
}
