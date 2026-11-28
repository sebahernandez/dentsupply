import type { ReactNode } from 'react';
import { AccountTypeGate } from '@/features/session/account-type-gate';
import { SupplierProvider } from '@/features/supplier/supplier-provider';

/** Supplier-only area (the API enforces it too, with a 403). */
export default function Layout({ children }: { children: ReactNode }) {
  return (
    <AccountTypeGate allow="SUPPLIER">
      <SupplierProvider>{children}</SupplierProvider>
    </AccountTypeGate>
  );
}
