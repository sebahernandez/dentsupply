'use client';

import Link from 'next/link';
import { FormError } from '@/components/form/fields';
import { AuthCard } from '@/components/layout/auth-card';
import { Button, buttonVariants } from '@/components/ui/button';
import type { ClinicRole } from '@/lib/api/types';
import { ROLE_LABELS } from '@/features/clinics/clinic-views';

export type ViewerState =
  /** Not signed in: offer sign in / sign up and come back here. */
  | { kind: 'anonymous'; signInHref: string; signUpHref: string }
  /** Signed in but the profile still lacks its specialty. */
  | { kind: 'incomplete'; completeProfileHref: string }
  /** Signed in and able to answer. */
  | { kind: 'ready'; email: string };

export interface InvitationViewProps {
  clinicName: string;
  role: ClinicRole;
  viewer: ViewerState;
  pending: boolean;
  error?: string;
  onAccept: () => void;
  onReject: () => void;
  /** Lets the viewer switch to the invited account. */
  onSignOut: () => void;
}

/** The invitation as seen by its recipient (HU-013). */
export function InvitationView({
  clinicName,
  role,
  viewer,
  pending,
  error,
  onAccept,
  onReject,
  onSignOut,
}: InvitationViewProps) {
  return (
    <AuthCard
      title="Te invitaron a una clínica"
      description={
        <>
          La clínica <strong>{clinicName}</strong> te invitó como{' '}
          <strong>{ROLE_LABELS[role].toLowerCase()}</strong>. Unirte no da
          acceso a tus búsquedas, listas, documentos ni solicitudes a otros
          miembros, ni a los de ellos.
        </>
      }
    >
      <FormError>{error}</FormError>
      {viewer.kind === 'anonymous' ? (
        <div className="grid gap-3">
          <p className="text-sm">
            Para responder, inicia sesión con la cuenta del correo invitado o
            crea una.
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
          <p className="text-sm">
            Antes de responder, completa tu especialidad odontológica.
          </p>
          <Link href={viewer.completeProfileHref} className={buttonVariants()}>
            Completar mi perfil
          </Link>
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
