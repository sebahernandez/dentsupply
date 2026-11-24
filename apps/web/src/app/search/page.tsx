import type { Metadata } from 'next';
import { Suspense } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { SearchContainer } from '@/features/search/search-container';
import { AppShell } from '@/features/session/app-shell';

export const metadata: Metadata = { title: 'Buscar insumos' };

// Open to anonymous visitors (two free searches): the session gate is off here
// and the API decides what each caller may do.
export default function Page() {
  return (
    <AppShell requireSession={false}>
      <Suspense fallback={<PageLoading />}>
        <SearchContainer />
      </Suspense>
    </AppShell>
  );
}
