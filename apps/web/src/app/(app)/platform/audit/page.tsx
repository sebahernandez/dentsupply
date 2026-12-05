import type { Metadata } from 'next';
import { PlatformAuditContainer } from '@/features/platform/audit-container';

export const metadata: Metadata = { title: 'Auditoría' };

export default function Page() {
  return <PlatformAuditContainer />;
}
