'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { buttonVariants } from '@/components/ui/button';
import { PanelNav } from './panel-nav';
import { useMySupplier } from './supplier-provider';
import { SUPPLIER_ROLE_LABELS } from './supplier-views';
import type { MySupplier } from '@/lib/api/types';

/**
 * Frame of every supplier panel page: the supplier name, the role and the
 * sections that role may use. Accounts without a supplier are sent back to
 * the request screen.
 */
export function PanelFrame({
  title,
  children,
}: {
  title: string;
  children: (supplier: MySupplier) => ReactNode;
}) {
  const { supplier } = useMySupplier();
  const pathname = usePathname();
  if (!supplier) {
    return (
      <div className="mx-auto grid max-w-md gap-4 py-12 text-center">
        <h1 className="font-heading text-2xl font-semibold">{title}</h1>
        <p className="text-sm text-muted-foreground">
          Tu cuenta aún no pertenece a un proveedor aprobado.
        </p>
        <Link
          href="/supplier"
          className={buttonVariants({ variant: 'outline' })}
        >
          Ir a mi solicitud de proveedor
        </Link>
      </div>
    );
  }
  return (
    <div className="mx-auto grid w-full max-w-3xl gap-6">
      <div className="grid gap-1">
        <p className="text-sm text-muted-foreground">
          {supplier.name} · {SUPPLIER_ROLE_LABELS[supplier.role]}
        </p>
        <h1 className="font-heading text-2xl font-semibold">{title}</h1>
      </div>
      <PanelNav role={supplier.role} currentPath={pathname} />
      {children(supplier)}
    </div>
  );
}
