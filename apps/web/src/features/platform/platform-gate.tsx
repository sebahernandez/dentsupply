'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { NotFoundView } from '@/components/layout/not-found-view';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { useCapabilities } from '@/features/session/capabilities-provider';
import { errorMessage } from '@/lib/errors/messages';
import { cn } from '@/lib/utils';

export const PLATFORM_LINKS = [
  { href: '/platform/supplier-requests', label: 'Solicitudes' },
  { href: '/platform/suppliers', label: 'Proveedores' },
  { href: '/platform/sources', label: 'Fuentes' },
  { href: '/platform/audit', label: 'Auditoría' },
] as const;

/**
 * Shows the administration screens only to PLATFORM_ADMIN. Everyone else sees
 * the generic not-found page, exactly like a route that does not exist (the
 * API also answers 404 to them), so nothing reveals that the area exists.
 */
export function PlatformGate({ children }: { children: ReactNode }) {
  const { state, reload } = useCapabilities();
  const pathname = usePathname();
  if (state.status === 'loading') return <PageLoading />;
  if (state.status === 'error') {
    return <PageError message={errorMessage(state.error)} onRetry={reload} />;
  }
  if (!state.capabilities.platformAdmin) return <NotFoundView />;
  return (
    <div className="grid gap-6">
      <nav aria-label="Administración" className="flex flex-wrap gap-1">
        {PLATFORM_LINKS.map((link) => {
          const active = pathname.startsWith(link.href);
          return (
            <Link
              key={link.href}
              href={link.href}
              aria-current={active ? 'page' : undefined}
              className={cn(
                'rounded-md border px-2.5 py-1 text-sm text-muted-foreground hover:text-foreground',
                active && 'bg-muted text-foreground',
              )}
            >
              {link.label}
            </Link>
          );
        })}
      </nav>
      {children}
    </div>
  );
}
