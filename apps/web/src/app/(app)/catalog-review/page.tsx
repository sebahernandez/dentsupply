import type { Metadata } from 'next';
import { QueueContainer } from '@/features/catalog-review/queue-container';

export const metadata: Metadata = { title: 'Revisión de catálogo' };

export default function Page() {
  return <QueueContainer />;
}
