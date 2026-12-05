import Link from 'next/link';
import type { SupplierRole } from '@/lib/api/types';
import { cn } from '@/lib/utils';
import { abilitiesOf } from './permissions';

export interface PanelLink {
  href: string;
  label: string;
}

/** Sections a role sees in the supplier panel (the API enforces them too). */
export function panelLinks(role: SupplierRole): PanelLink[] {
  const abilities = abilitiesOf(role);
  return [
    { href: '/supplier', label: 'Resumen' },
    { href: '/supplier/catalog', label: 'Catálogo' },
    { href: '/supplier/integrations', label: 'Integraciones' },
    { href: '/supplier/analytics', label: 'Analítica' },
    ...(abilities.manageMembers
      ? [{ href: '/supplier/members', label: 'Miembros' }]
      : []),
    ...(abilities.manageInvitations
      ? [{ href: '/supplier/invitations', label: 'Invitaciones' }]
      : []),
    ...(abilities.seeAudit
      ? [{ href: '/supplier/audit', label: 'Auditoría' }]
      : []),
    { href: '/supplier/subscription', label: 'Suscripción' },
  ];
}

export function PanelNav({
  role,
  currentPath,
}: {
  role: SupplierRole;
  currentPath: string;
}) {
  return (
    <nav aria-label="Panel del proveedor" className="flex flex-wrap gap-1">
      {panelLinks(role).map((link) => {
        const active =
          link.href === '/supplier'
            ? currentPath === '/supplier'
            : currentPath.startsWith(link.href);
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
  );
}
