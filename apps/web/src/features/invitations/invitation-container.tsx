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
import type { InvitationLookup } from '@/lib/api/types';
import { errorMessage } from '@/lib/errors/messages';
import { withNext } from '@/lib/safe-redirect';
import { InvitationView, type ViewerState } from './invitation-view';

/** HU-013 / HU-014: public invitation landing, then accept or reject. */
export function InvitationContainer() {
  const token = useSearchParams().get('token') ?? '';
  const router = useRouter();
  const { session, signOut } = useSession();

  const lookup = useCallback(
    async (): Promise<InvitationLookup> =>
      token === '' ? { valid: false } : api.lookupInvitation(token),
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
      const { clinicId } = await api.acceptInvitation(token);
      router.replace(`/clinics/${clinicId}`);
    } catch (failure) {
      setError(errorMessage(failure));
      setPending(false);
    }
  }

  async function reject() {
    setPending(true);
    setError(undefined);
    try {
      await api.rejectInvitation(token);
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
        description="Venció, fue revocada, ya se usó o el enlace fue alterado. Pide a un administrador de la clínica que te invite de nuevo."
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
        description={`No te uniste a ${resource.data.clinicName}.`}
      >
        <Link
          href="/clinics"
          className={buttonVariants({ variant: 'outline' })}
        >
          Ir a mis clínicas
        </Link>
      </AuthCard>
    );
  }

  const here = `/accept-invitation?token=${encodeURIComponent(token)}`;
  let viewer: ViewerState;
  if (session.status === 'authenticated') {
    viewer = session.user.profileComplete
      ? { kind: 'ready', email: session.user.email }
      : {
          kind: 'incomplete',
          completeProfileHref: withNext('/complete-profile', here),
        };
  } else {
    viewer = {
      kind: 'anonymous',
      signInHref: withNext('/sign-in', here),
      signUpHref: withNext('/sign-up', here),
    };
  }

  return (
    <InvitationView
      clinicName={resource.data.clinicName}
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
