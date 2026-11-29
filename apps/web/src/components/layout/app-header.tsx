import Link from 'next/link';
import { Button } from '@/components/ui/button';
import type { AccountType } from '@/lib/api/types';
import { cn } from '@/lib/utils';

export interface AppHeaderProps {
  userName: string;
  currentPath: string;
  signingOut: boolean;
  onSignOut: () => void;
  /** Hide the section links (onboarding only offers sign out). */
  minimal?: boolean;
  /** Staff only: the catalog review entry. */
  showCatalogReview?: boolean;
  /** Staff only: the administration area (PLATFORM_ADMIN). */
  showPlatform?: boolean;
  /** Decides which links are offered (the API still enforces the type). */
  accountType?: AccountType | null;
}

const PROFESSIONAL_LINKS = [
  { href: '/search', label: 'Buscar' },
  { href: '/lists', label: 'Mis listas' },
  { href: '/history', label: 'Historial' },
  { href: '/clinics', label: 'Clínicas' },
  { href: '/profile', label: 'Perfil' },
] as const;

/** A supplier has no search history and no clinics (HU-007). */
const SUPPLIER_LINKS = [
  { href: '/search', label: 'Buscar' },
  { href: '/supplier', label: 'Proveedor' },
  { href: '/profile', label: 'Perfil' },
] as const;

export function AppHeader({
  userName,
  currentPath,
  signingOut,
  onSignOut,
  minimal = false,
  showCatalogReview = false,
  showPlatform = false,
  accountType = 'PROFESSIONAL',
}: AppHeaderProps) {
  const base = accountType === 'SUPPLIER' ? SUPPLIER_LINKS : PROFESSIONAL_LINKS;
  const links = [
    ...base,
    ...(showCatalogReview
      ? [{ href: '/catalog-review', label: 'Revisión de catálogo' }]
      : []),
    ...(showPlatform ? [{ href: '/platform', label: 'Administración' }] : []),
  ];
  return (
    <header className="border-b">
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
        <Link href="/" className="font-heading text-base font-semibold">
          DentSupply
        </Link>
        {minimal ? null : (
          <nav aria-label="Principal" className="flex gap-1">
            {links.map((link) => {
              const active = currentPath.startsWith(link.href);
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  aria-current={active ? 'page' : undefined}
                  className={cn(
                    'rounded-md px-2.5 py-1 text-sm text-muted-foreground hover:text-foreground',
                    active && 'bg-muted text-foreground',
                  )}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>
        )}
        <div className="ml-auto flex items-center gap-3 text-sm">
          <span className="text-muted-foreground" data-testid="header-user">
            {userName}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={onSignOut}
            disabled={signingOut}
          >
            {signingOut ? 'Saliendo…' : 'Cerrar sesión'}
          </Button>
        </div>
      </div>
    </header>
  );
}
