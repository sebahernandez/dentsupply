import type { ReactNode } from 'react';
import { AccountTypeGate } from '@/features/session/account-type-gate';

/** Professional-only area (the API enforces it too, with a 403). */
export default function Layout({ children }: { children: ReactNode }) {
  return <AccountTypeGate allow="PROFESSIONAL">{children}</AccountTypeGate>;
}
