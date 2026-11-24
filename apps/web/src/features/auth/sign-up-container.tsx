'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useState } from 'react';
import { StatusMessage } from '@/components/form/fields';
import { AuthCard } from '@/components/layout/auth-card';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { useResource } from '@/hooks/use-resource';
import { api } from '@/lib/api/endpoints';
import type { AccountType } from '@/lib/api/types';
import { errorMessage, describeError } from '@/lib/errors/messages';
import { safeNext, withNext } from '@/lib/safe-redirect';
import { ResendVerification } from './resend-verification';
import { SignUpFooter, SignUpForm, type SignUpValues } from './sign-up-form';

export function SignUpContainer() {
  const next = safeNext(useSearchParams().get('next'), '');
  const signInHref = next ? withNext('/sign-in', next) : '/sign-in';

  const loadSpecialties = useCallback(
    (signal: AbortSignal) => api.specialties({ signal }),
    [],
  );
  const { resource, reload } = useResource(loadSpecialties);

  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState<string>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [registeredEmail, setRegisteredEmail] = useState<string>();
  const [resendPending, setResendPending] = useState(false);
  const [resendStatus, setResendStatus] = useState<string>();
  const [resendError, setResendError] = useState<string>();

  async function handleSubmit(values: SignUpValues) {
    setPending(true);
    setFormError(undefined);
    setFieldErrors({});
    try {
      await api.register({
        name: values.name,
        email: values.email,
        // Empty is sent as missing so the API reports it on the field.
        accountType: (values.accountType || undefined) as AccountType,
        // A SUPPLIER account must not send a specialty.
        specialty:
          values.accountType === 'PROFESSIONAL'
            ? values.specialty || undefined
            : undefined,
        password: values.password,
      });
      setRegisteredEmail(values.email);
    } catch (error) {
      const failure = describeError(error);
      setFieldErrors(failure.fields);
      setFormError(failure.formError);
    } finally {
      setPending(false);
    }
  }

  async function handleResend() {
    if (!registeredEmail) return;
    setResendPending(true);
    setResendError(undefined);
    setResendStatus(undefined);
    try {
      const { message } = await api.resendVerification(registeredEmail);
      setResendStatus(message);
    } catch (error) {
      setResendError(errorMessage(error));
    } finally {
      setResendPending(false);
    }
  }

  if (registeredEmail) {
    return (
      <AuthCard
        title="Revisa tu correo para continuar"
        description="Si el correo no llega en unos minutos, revisa la carpeta de spam o pide un nuevo envío."
        footer={
          <Link className="underline underline-offset-4" href={signInHref}>
            Ir a iniciar sesión
          </Link>
        }
      >
        <p className="text-sm">
          Para activar tu cuenta abre el enlace de verificación que enviamos a{' '}
          <strong>{registeredEmail}</strong>.
          {next
            ? ' Después de verificar, vuelve a abrir el enlace de tu invitación para continuar.'
            : ''}
        </p>
        <ResendVerification
          pending={resendPending}
          status={resendStatus}
          error={resendError}
          onResend={handleResend}
        />
        <StatusMessage />
      </AuthCard>
    );
  }

  return (
    <AuthCard
      title="Crear cuenta"
      description="Para profesionales del área odontológica y proveedores de insumos."
      footer={<SignUpFooter signInHref={signInHref} />}
    >
      {resource.status === 'loading' ? <PageLoading /> : null}
      {resource.status === 'error' ? (
        <PageError message={errorMessage(resource.error)} onRetry={reload} />
      ) : null}
      {resource.status === 'ready' ? (
        <SignUpForm
          specialties={resource.data.specialties}
          pending={pending}
          formError={formError}
          fieldErrors={fieldErrors}
          onSubmit={handleSubmit}
        />
      ) : null}
    </AuthCard>
  );
}
