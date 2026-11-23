'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useState } from 'react';
import { AuthCard } from '@/components/layout/auth-card';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { useAuthenticatedUser } from '@/features/session/use-authenticated-user';
import { useSession } from '@/features/session/session-provider';
import { useResource } from '@/hooks/use-resource';
import { api } from '@/lib/api/endpoints';
import { errorMessage, describeError } from '@/lib/errors/messages';
import { safeNext } from '@/lib/safe-redirect';
import { SpecialtyForm } from './specialty-form';

/** HU-008: accounts created with Google must set their specialty first. */
export function CompleteProfileContainer() {
  const user = useAuthenticatedUser();
  const { setUser } = useSession();
  const router = useRouter();
  const next = safeNext(useSearchParams().get('next'));

  const loadSpecialties = useCallback(
    (signal: AbortSignal) => api.specialties({ signal }),
    [],
  );
  const { resource, reload } = useResource(loadSpecialties);

  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState<string>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function handleSubmit(specialty: string) {
    setFormError(undefined);
    setFieldErrors({});
    if (!specialty) {
      // Nothing to send: say what is missing without a round trip.
      setFieldErrors({ specialty: 'Selecciona tu especialidad' });
      return;
    }
    setPending(true);
    try {
      const { user: updated } = await api.updateProfile(user.id, {
        specialty,
      });
      setUser(updated);
      router.replace(next);
    } catch (error) {
      const failure = describeError(error);
      setFieldErrors(failure.fields);
      setFormError(failure.formError);
      setPending(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-md">
      <AuthCard
        title="Completa tu perfil"
        description="Para usar DentSupply necesitamos tu especialidad odontológica."
      >
        {resource.status === 'loading' ? <PageLoading /> : null}
        {resource.status === 'error' ? (
          <PageError message={errorMessage(resource.error)} onRetry={reload} />
        ) : null}
        {resource.status === 'ready' ? (
          <SpecialtyForm
            specialties={resource.data.specialties}
            pending={pending}
            formError={formError}
            fieldErrors={fieldErrors}
            onSubmit={handleSubmit}
          />
        ) : null}
      </AuthCard>
    </div>
  );
}
