import type { Metadata } from 'next';
import { HistoryContainer } from '@/features/search/history-container';

export const metadata: Metadata = { title: 'Historial de búsquedas' };

export default function Page() {
  return <HistoryContainer />;
}
