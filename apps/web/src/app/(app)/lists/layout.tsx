import type { ReactNode } from 'react';
import { AccountTypeGate } from '@/features/session/account-type-gate';

/** Private lists are for professionals (the API enforces it with a 403). */
export default function Layout({ children }: { children: ReactNode }) {
  return <AccountTypeGate allow="PROFESSIONAL">{children}</AccountTypeGate>;
}
