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
import type { AccountType } from '@/lib/api/types';
import { ProfileTypeForm } from './profile-type-form';

/**
 * HU-008: accounts created with Google must choose their account type (and,
 * as a PROFESSIONAL, their specialty) first. One request sends both.
 */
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

  async function handleSubmit(values: {
    accountType: string;
    specialty: string;
  }) {
    setFormError(undefined);
    setFieldErrors({});
    // Nothing to send: say what is missing without a round trip.
    if (!values.accountType) {
      setFieldErrors({ accountType: 'Selecciona el tipo de cuenta' });
      return;
    }
    if (values.accountType === 'PROFESSIONAL' && !values.specialty) {
      setFieldErrors({ specialty: 'Selecciona tu especialidad' });
      return;
    }
    setPending(true);
    try {
      const { user: updated } = await api.updateProfile(user.id, {
        accountType: values.accountType as AccountType,
        ...(values.accountType === 'PROFESSIONAL'
          ? { specialty: values.specialty }
          : {}),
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
        description="Para usar DentSupply elige el tipo de cuenta. Si eres profesional, necesitamos también tu especialidad odontológica."
      >
        {resource.status === 'loading' ? <PageLoading /> : null}
        {resource.status === 'error' ? (
          <PageError message={errorMessage(resource.error)} onRetry={reload} />
        ) : null}
        {resource.status === 'ready' ? (
          <ProfileTypeForm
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
