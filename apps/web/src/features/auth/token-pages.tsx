'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useState } from 'react';
import { AuthCard } from '@/components/layout/auth-card';
import { PageLoading } from '@/components/layout/page-states';
import { buttonVariants } from '@/components/ui/button';
import { useOneShot } from '@/hooks/use-one-shot';
import { api } from '@/lib/api/endpoints';
import { isApiError } from '@/lib/api/client';
import { errorMessage, describeError } from '@/lib/errors/messages';
import { EmailRequestForm } from './email-request-form';
import { NewPasswordForm } from './new-password-form';

/** HU-007: the verification link lands here and is consumed once. */
export function VerifyEmailContainer() {
  const token = useSearchParams().get('token') ?? '';
  const run = useCallback(() => api.verifyEmail(token), [token]);
  const state = useOneShot(run, token !== '');

  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function handleResend(email: string) {
    setPending(true);
    setStatus(undefined);
    setFormError(undefined);
    setFieldErrors({});
    try {
      const { message } = await api.resendVerification(email);
      setStatus(message);
    } catch (error) {
      const failure = describeError(error);
      setFieldErrors(failure.fields);
      setFormError(failure.formError);
    } finally {
      setPending(false);
    }
  }

  if (token !== '' && state.status === 'working') {
    return <PageLoading label="Verificando tu correo…" />;
  }
  if (token !== '' && state.status === 'done') {
    return (
      <AuthCard
        title="Correo verificado"
        description="Tu cuenta quedó activa. Ya puedes iniciar sesión."
      >
        <Link href="/sign-in" className={buttonVariants()}>
          Iniciar sesión
        </Link>
      </AuthCard>
    );
  }
  const serverMessage =
    state.status === 'error' &&
    !(isApiError(state.error) && state.error.code === 'INVALID_LINK')
      ? errorMessage(state.error)
      : undefined;
  return (
    <AuthCard
      title="El enlace no es válido"
      description={
        serverMessage ??
        'El enlace de verificación venció o ya se usó. Pide uno nuevo con tu correo.'
      }
    >
      <EmailRequestForm
        submitLabel="Reenviar correo de verificación"
        pendingLabel="Reenviando…"
        pending={pending}
        status={status}
        formError={formError}
        fieldErrors={fieldErrors}
        onSubmit={handleResend}
      />
    </AuthCard>
  );
}

/** HU-011: the email-change link lands here and is consumed once. */
export function ConfirmEmailChangeContainer() {
  const token = useSearchParams().get('token') ?? '';
  const run = useCallback(() => api.confirmEmailChange(token), [token]);
  const state = useOneShot(run, token !== '');

  if (token !== '' && state.status === 'working') {
    return <PageLoading label="Confirmando tu nuevo correo…" />;
  }
  if (token !== '' && state.status === 'done') {
    return (
      <AuthCard
        title="Correo actualizado"
        description="Desde ahora usarás tu nuevo correo para ingresar."
      >
        <Link href="/profile" className={buttonVariants()}>
          Ir a mi perfil
        </Link>
      </AuthCard>
    );
  }
  return (
    <AuthCard
      title="El enlace no es válido"
      description="El enlace venció, ya se usó o el correo ya pertenece a otra cuenta. Inicia sesión y solicita el cambio otra vez desde tu perfil."
    >
      <Link href="/profile" className={buttonVariants({ variant: 'outline' })}>
        Ir a mi perfil
      </Link>
    </AuthCard>
  );
}

/** HU-010: request a recovery link (generic answer). */
export function ForgotPasswordContainer() {
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<string>();
  const [formError, setFormError] = useState<string>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function handleSubmit(email: string) {
    setPending(true);
    setStatus(undefined);
    setFormError(undefined);
    setFieldErrors({});
    try {
      const { message } = await api.forgotPassword(email);
      setStatus(message);
    } catch (error) {
      const failure = describeError(error);
      setFieldErrors(failure.fields);
      setFormError(failure.formError);
    } finally {
      setPending(false);
    }
  }

  return (
    <AuthCard
      title="Recuperar contraseña"
      description="Te enviaremos un enlace para definir una nueva contraseña."
      footer={
        <Link className="underline underline-offset-4" href="/sign-in">
          Volver a iniciar sesión
        </Link>
      }
    >
      <EmailRequestForm
        submitLabel="Enviar enlace"
        pendingLabel="Enviando…"
        pending={pending}
        status={status}
        formError={formError}
        fieldErrors={fieldErrors}
        onSubmit={handleSubmit}
      />
    </AuthCard>
  );
}

/** HU-010 / HU-011: set a password with a single-use link. */
export function ResetPasswordContainer() {
  const token = useSearchParams().get('token') ?? '';
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState(false);
  const [invalid, setInvalid] = useState(token === '');
  const [formError, setFormError] = useState<string>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  async function handleSubmit(newPassword: string) {
    setPending(true);
    setFormError(undefined);
    setFieldErrors({});
    try {
      await api.resetPassword(token, newPassword);
      setDone(true);
    } catch (error) {
      const failure = describeError(error);
      if (
        isApiError(error) &&
        (error.code === 'INVALID_LINK' || 'token' in failure.fields)
      ) {
        // An unusable link: ask for a new one. A policy error keeps it usable.
        setInvalid(true);
      } else {
        setFieldErrors(failure.fields);
        setFormError(failure.formError);
      }
    } finally {
      setPending(false);
    }
  }

  if (done) {
    return (
      <AuthCard
        title="Contraseña actualizada"
        description="Cerramos tus sesiones anteriores por seguridad. Inicia sesión con tu nueva contraseña."
      >
        <Link href="/sign-in" className={buttonVariants()}>
          Iniciar sesión
        </Link>
      </AuthCard>
    );
  }
  if (invalid) {
    return (
      <AuthCard
        title="El enlace no es válido"
        description="El enlace venció, ya se usó o fue alterado. Pide uno nuevo."
      >
        <Link href="/forgot-password" className={buttonVariants()}>
          Solicitar un enlace nuevo
        </Link>
      </AuthCard>
    );
  }
  return (
    <AuthCard
      title="Define tu contraseña"
      description="Elige una contraseña nueva para tu cuenta."
    >
      <NewPasswordForm
        pending={pending}
        formError={formError}
        fieldErrors={fieldErrors}
        onSubmit={handleSubmit}
      />
    </AuthCard>
  );
}
