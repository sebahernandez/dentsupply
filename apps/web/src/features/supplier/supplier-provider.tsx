'use client';

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  type ReactNode,
} from 'react';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { useResource } from '@/hooks/use-resource';
import { api } from '@/lib/api/endpoints';
import type { MySupplier } from '@/lib/api/types';
import { errorMessage } from '@/lib/errors/messages';

interface SupplierContextValue {
  /** The caller's supplier, or null while the account has none. */
  supplier: MySupplier | null;
  reload: () => void;
}

const SupplierContext = createContext<SupplierContextValue | null>(null);

/**
 * The supplier of the signed-in SUPPLIER account (role and subscription
 * state), loaded once for the whole /supplier area. A UX hint: every panel
 * request is authorized again by the API.
 */
export function SupplierProvider({ children }: { children: ReactNode }) {
  const load = useCallback(
    (signal: AbortSignal) => api.mySupplier({ signal }),
    [],
  );
  const { resource, reload } = useResource(load);
  const supplier = resource.status === 'ready' ? resource.data.supplier : null;
  const value = useMemo(() => ({ supplier, reload }), [supplier, reload]);

  if (resource.status === 'loading') return <PageLoading />;
  if (resource.status === 'error') {
    return (
      <PageError message={errorMessage(resource.error)} onRetry={reload} />
    );
  }
  return <SupplierContext value={value}>{children}</SupplierContext>;
}

export function useMySupplier(): SupplierContextValue {
  const value = useContext(SupplierContext);
  if (!value) {
    throw new Error('useMySupplier must be used inside SupplierProvider');
  }
  return value;
}
