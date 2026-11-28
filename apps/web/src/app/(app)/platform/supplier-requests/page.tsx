import type { Metadata } from 'next';
import { RequestsContainer } from '@/features/platform/requests-container';

export const metadata: Metadata = { title: 'Solicitudes de proveedor' };

export default function Page() {
  return <RequestsContainer />;
}
