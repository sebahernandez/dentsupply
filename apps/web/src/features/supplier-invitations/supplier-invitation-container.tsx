'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useState } from 'react';
import { AuthCard } from '@/components/layout/auth-card';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { buttonVariants } from '@/components/ui/button';
import { useSession } from '@/features/session/session-provider';
import { useResource } from '@/hooks/use-resource';
import { api } from '@/lib/api/endpoints';
import type { SupplierInvitationLookup } from '@/lib/api/types';
import { errorMessage } from '@/lib/errors/messages';
import { withNext } from '@/lib/safe-redirect';
import {
  SupplierInvitationView,
  type SupplierViewerState,
} from './supplier-invitation-view';

/** HU-041: public supplier-invitation landing, then accept or reject. */
export function SupplierInvitationContainer() {
  const token = useSearchParams().get('token') ?? '';
  const router = useRouter();
  const { session, signOut } = useSession();

  const lookup = useCallback(
    async (): Promise<SupplierInvitationLookup> =>
      token === '' ? { valid: false } : api.lookupSupplierInvitation(token),
    [token],
  );
  const { resource, reload } = useResource(lookup);

  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();
  const [rejected, setRejected] = useState(false);

  async function accept() {
    setPending(true);
    setError(undefined);
    try {
      await api.acceptSupplierInvitation(token);
      router.replace('/supplier');
    } catch (failure) {
      setError(errorMessage(failure));
      setPending(false);
    }
  }

  async function reject() {
    setPending(true);
    setError(undefined);
    try {
      await api.rejectSupplierInvitation(token);
      setRejected(true);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setPending(false);
    }
  }

  if (resource.status === 'loading' || session.status === 'loading') {
    return <PageLoading />;
  }
  if (resource.status === 'error') {
    return (
      <PageError message={errorMessage(resource.error)} onRetry={reload} />
    );
  }
  if (!resource.data.valid) {
    return (
      <AuthCard
        title="La invitación no es válida"
        description="Venció, fue revocada, ya se usó o el enlace fue alterado. Pide a un propietario del proveedor que te invite de nuevo."
      >
        <Link href="/" className={buttonVariants({ variant: 'outline' })}>
          Ir al inicio
        </Link>
      </AuthCard>
    );
  }
  if (rejected) {
    return (
      <AuthCard
        title="Rechazaste la invitación"
        description={`No te uniste a ${resource.data.supplierName}.`}
      >
        <Link
          href="/supplier"
          className={buttonVariants({ variant: 'outline' })}
        >
          Ir a mi área de proveedor
        </Link>
      </AuthCard>
    );
  }

  const here = `/accept-supplier-invitation?token=${encodeURIComponent(token)}`;
  let viewer: SupplierViewerState;
  if (session.status === 'authenticated') {
    if (!session.user.profileComplete) {
      viewer = {
        kind: 'incomplete',
        completeProfileHref: withNext('/complete-profile', here),
      };
    } else if (session.user.accountType !== 'SUPPLIER') {
      viewer = { kind: 'professional' };
    } else {
      viewer = { kind: 'ready', email: session.user.email };
    }
  } else {
    viewer = {
      kind: 'anonymous',
      signInHref: withNext('/sign-in', here),
      signUpHref: withNext('/sign-up', here),
    };
  }

  return (
    <SupplierInvitationView
      supplierName={resource.data.supplierName}
      role={resource.data.role}
      viewer={viewer}
      pending={pending}
      error={error}
      onAccept={accept}
      onReject={reject}
      onSignOut={() => void signOut()}
    />
  );
}
