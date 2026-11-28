import type { Metadata } from 'next';
import { SuppliersContainer } from '@/features/platform/suppliers-containers';

export const metadata: Metadata = { title: 'Proveedores' };

export default function Page() {
  return <SuppliersContainer />;
}
