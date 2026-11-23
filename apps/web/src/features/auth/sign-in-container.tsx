'use client';

import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useState } from 'react';
import { AuthCard } from '@/components/layout/auth-card';
import { useSession } from '@/features/session/session-provider';
import { useResource } from '@/hooks/use-resource';
import { api } from '@/lib/api/endpoints';
import { isApiError } from '@/lib/api/client';
import {
  ERROR_MESSAGES,
  errorMessage,
  describeError,
  oauthErrorMessage,
} from '@/lib/errors/messages';
import { safeNext, withNext } from '@/lib/safe-redirect';
import { ResendVerification } from './resend-verification';
import { SignInForm } from './sign-in-form';

export function SignInContainer() {
  const router = useRouter();
  const { setUser } = useSession();
  const params = useSearchParams();
  const nextParam = params.get('next');
  const next = safeNext(nextParam);
  const oauthError = params.get('error');

  const loadProviders = useCallback(
    (signal: AbortSignal) => api.providers({ signal }),
    [],
  );
  const { resource: providers } = useResource(loadProviders);
  // If the provider list cannot be read, only the local form is offered.
  const googleAvailable = providers.status === 'ready' && providers.data.google;

  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState<string>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [unverifiedEmail, setUnverifiedEmail] = useState<string>();
  const [resendPending, setResendPending] = useState(false);
  const [resendStatus, setResendStatus] = useState<string>();
  const [resendError, setResendError] = useState<string>();
  const [googlePending, setGooglePending] = useState(false);

  async function handleSubmit(values: { email: string; password: string }) {
    setPending(true);
    setFormError(undefined);
    setFieldErrors({});
    setUnverifiedEmail(undefined);
    setResendStatus(undefined);
    setResendError(undefined);
    try {
      const { user } = await api.login(values.email, values.password);
      setUser(user);
      router.replace(
        user.profileComplete ? next : withNext('/complete-profile', next),
      );
    } catch (error) {
      const failure = describeError(error);
      setFieldErrors(failure.fields);
      setFormError(failure.formError);
      if (isApiError(error) && error.code === 'EMAIL_NOT_VERIFIED') {
        setUnverifiedEmail(values.email);
      }
      setPending(false);
    }
  }

  async function handleResend() {
    if (!unverifiedEmail) return;
    setResendPending(true);
    setResendStatus(undefined);
    setResendError(undefined);
    try {
      const { message } = await api.resendVerification(unverifiedEmail);
      setResendStatus(message);
    } catch (error) {
      setResendError(errorMessage(error));
    } finally {
      setResendPending(false);
    }
  }

  async function handleGoogle() {
    setGooglePending(true);
    setFormError(undefined);
    const origin = window.location.origin;
    try {
      const { url } = await api.startGoogleSignIn({
        callbackURL: `${origin}${next}`,
        newUserCallbackURL: `${origin}${withNext('/complete-profile', next)}`,
        errorCallbackURL: `${origin}/sign-in`,
      });
      if (!url) throw new Error('missing authorization url');
      window.location.assign(url);
    } catch {
      setFormError(ERROR_MESSAGES.GOOGLE_UNAVAILABLE);
      setGooglePending(false);
    }
  }

  const signUpHref = nextParam ? withNext('/sign-up', next) : '/sign-up';
  return (
    <AuthCard
      title="Iniciar sesión"
      footer={
        <p>
          ¿No tienes cuenta?{' '}
          <Link
            className="text-foreground underline underline-offset-4"
            href={signUpHref}
          >
            Crear cuenta
          </Link>
        </p>
      }
    >
      <SignInForm
        pending={pending}
        formError={
          formError ?? (oauthError ? oauthErrorMessage(oauthError) : undefined)
        }
        fieldErrors={fieldErrors}
        onSubmit={handleSubmit}
        extra={
          unverifiedEmail ? (
            <ResendVerification
              pending={resendPending}
              status={resendStatus}
              error={resendError}
              onResend={handleResend}
            />
          ) : null
        }
        googleAvailable={googleAvailable}
        googlePending={googlePending}
        onGoogle={handleGoogle}
      />
    </AuthCard>
  );
}
