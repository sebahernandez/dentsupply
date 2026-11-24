'use client';

import Link from 'next/link';
import { FormError } from '@/components/form/fields';
import { AuthCard } from '@/components/layout/auth-card';
import { Button, buttonVariants } from '@/components/ui/button';
import type { SupplierRole } from '@/lib/api/types';
import { SUPPLIER_ROLE_LABELS } from '@/features/supplier/supplier-views';

export type SupplierViewerState =
  /** Not signed in: offer sign in / sign up and come back here. */
  | { kind: 'anonymous'; signInHref: string; signUpHref: string }
  /** Signed in but the profile is incomplete. */
  | { kind: 'incomplete'; completeProfileHref: string }
  /** A professional account cannot join a supplier. */
  | { kind: 'professional' }
  /** Signed in with a SUPPLIER account. */
  | { kind: 'ready'; email: string };

/** The supplier invitation as seen by its recipient (HU-041). */
export function SupplierInvitationView({
  supplierName,
  role,
  viewer,
  pending,
  error,
  onAccept,
  onReject,
  onSignOut,
}: {
  supplierName: string;
  role: SupplierRole;
  viewer: SupplierViewerState;
  pending: boolean;
  error?: string;
  onAccept: () => void;
  onReject: () => void;
  onSignOut: () => void;
}) {
  return (
    <AuthCard
      title="Te invitaron a un proveedor"
      description={
        <>
          El proveedor <strong>{supplierName}</strong> te invitó con el rol{' '}
          <strong>{SUPPLIER_ROLE_LABELS[role].toLowerCase()}</strong>. Solo una
          cuenta de proveedor verificada, que no pertenezca a otro proveedor,
          puede aceptar.
        </>
      }
    >
      <FormError>{error}</FormError>
      {viewer.kind === 'anonymous' ? (
        <div className="grid gap-3">
          <p className="text-sm">
            Para responder, inicia sesión con la cuenta de proveedor del correo
            invitado o crea una.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link href={viewer.signInHref} className={buttonVariants()}>
              Iniciar sesión
            </Link>
            <Link
              href={viewer.signUpHref}
              className={buttonVariants({ variant: 'outline' })}
            >
              Crear cuenta
            </Link>
          </div>
        </div>
      ) : null}
      {viewer.kind === 'incomplete' ? (
        <div className="grid gap-3">
          <p className="text-sm">Antes de responder, completa tu perfil.</p>
          <Link href={viewer.completeProfileHref} className={buttonVariants()}>
            Completar mi perfil
          </Link>
        </div>
      ) : null}
      {viewer.kind === 'professional' ? (
        <div className="grid gap-3">
          <p className="text-sm">
            Solo las cuentas de proveedor pueden unirse a un proveedor. Cierra
            sesión e ingresa con tu cuenta de proveedor.
          </p>
          <Button variant="outline" className="w-fit" onClick={onSignOut}>
            Usar otra cuenta
          </Button>
        </div>
      ) : null}
      {viewer.kind === 'ready' ? (
        <div className="grid gap-3">
          <p className="text-sm text-muted-foreground">
            Sesión iniciada como{' '}
            <strong className="text-foreground">{viewer.email}</strong>.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button onClick={onAccept} disabled={pending}>
              {pending ? 'Procesando…' : 'Aceptar invitación'}
            </Button>
            <Button variant="outline" onClick={onReject} disabled={pending}>
              Rechazar
            </Button>
          </div>
          <Button
            variant="link"
            size="sm"
            className="w-fit px-0"
            onClick={onSignOut}
          >
            Usar otra cuenta
          </Button>
        </div>
      ) : null}
    </AuthCard>
  );
}
