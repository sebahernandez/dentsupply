import type { Metadata } from 'next';
import { SourcesContainer } from '@/features/platform/sources-containers';

export const metadata: Metadata = { title: 'Fuentes' };

export default function Page() {
  return <SourcesContainer />;
}
