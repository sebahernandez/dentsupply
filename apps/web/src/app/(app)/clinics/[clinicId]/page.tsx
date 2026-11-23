import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { ClinicDetailContainer } from '@/features/clinics/clinics-containers';

export const metadata: Metadata = { title: 'Clínica' };

export default function Page({ params }: PageProps<'/clinics/[clinicId]'>) {
  return (
    <Suspense fallback={<PageLoading />}>
      <ClinicRoute params={params} />
    </Suspense>
  );
}

async function ClinicRoute({
  params,
}: {
  params: PageProps<'/clinics/[clinicId]'>['params'];
}) {
  const { clinicId } = await params;
  return <ClinicDetailContainer clinicId={clinicId} />;
}
