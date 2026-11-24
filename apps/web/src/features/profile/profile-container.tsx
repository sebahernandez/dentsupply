'use client';

import { useSearchParams } from 'next/navigation';
import { useCallback, useState } from 'react';
import { SectionCard } from '@/components/layout/section-card';
import { PageError, PageLoading } from '@/components/layout/page-states';
import { FormError, StatusMessage } from '@/components/form/fields';
import { useSession } from '@/features/session/session-provider';
import { useAuthenticatedUser } from '@/features/session/use-authenticated-user';
import { useResource } from '@/hooks/use-resource';
import { api } from '@/lib/api/endpoints';
import { isApiError } from '@/lib/api/client';
import {
  ERROR_MESSAGES,
  describeError,
  errorMessage,
  oauthErrorMessage,
} from '@/lib/errors/messages';
import {
  EmailChangeForm,
  GooglePanel,
  PasswordPanel,
  ProfileDetailsForm,
} from './profile-forms';
import { SessionsTable } from './sessions-table';

interface Outcome {
  status?: string;
  error?: string;
  fields: Record<string, string>;
}
const IDLE: Outcome = { fields: {} };

/** Runs `action` and turns its result into a status / error outcome. */
async function settle(
  action: () => Promise<string | undefined>,
): Promise<Outcome> {
  try {
    return { status: await action(), fields: {} };
  } catch (error) {
    const failure = describeError(error);
    return { error: failure.formError, fields: failure.fields };
  }
}

export function ProfileContainer() {
  const user = useAuthenticatedUser();
  const { setUser, refresh } = useSession();
  const params = useSearchParams();
  const oauthError = params.get('error');
  const reauthDone = params.get('reauth') === '1';

  const loadSpecialties = useCallback(
    (signal: AbortSignal) => api.specialties({ signal }),
    [],
  );
  const loadProviders = useCallback(
    (signal: AbortSignal) => api.providers({ signal }),
    [],
  );
  const loadSessions = useCallback(
    (signal: AbortSignal) => api.sessions({ signal }),
    [],
  );
  const { resource: specialties, reload: reloadSpecialties } =
    useResource(loadSpecialties);
  const { resource: providers } = useResource(loadProviders);
  const { resource: sessions, reload: reloadSessions } =
    useResource(loadSessions);

  const [details, setDetails] = useState<Outcome>(IDLE);
  const [detailsPending, setDetailsPending] = useState(false);
  const [emailChange, setEmailChange] = useState<Outcome>(IDLE);
  const [emailPending, setEmailPending] = useState(false);
  const [reauthPending, setReauthPending] = useState(false);
  const [password, setPassword] = useState<Outcome>(IDLE);
  const [passwordPending, setPasswordPending] = useState(false);
  const [google, setGoogle] = useState<Outcome>(IDLE);
  const [googlePending, setGooglePending] = useState(false);
  const [sessionsOutcome, setSessionsOutcome] = useState<Outcome>(IDLE);

  const googleConfigured =
    providers.status === 'ready' && providers.data.google;

  async function saveDetails(values: { name: string; specialty: string }) {
    setDetailsPending(true);
    setDetails(IDLE);
    setDetails(
      await settle(async () => {
        const { user: updated } = await api.updateProfile(user.id, {
          name: values.name,
          // A SUPPLIER account has no specialty.
          specialty:
            user.accountType === 'SUPPLIER'
              ? undefined
              : values.specialty || undefined,
        });
        setUser(updated);
        return 'Cambios guardados.';
      }),
    );
    setDetailsPending(false);
  }

  async function requestEmailChange(values: {
    newEmail: string;
    currentPassword: string;
  }) {
    setEmailPending(true);
    setEmailChange(IDLE);
    setEmailChange(
      await settle(async () => {
        await api.requestEmailChange({
          newEmail: values.newEmail,
          ...(user.hasPassword
            ? { currentPassword: values.currentPassword }
            : {}),
        });
        return 'Revisa tu correo para continuar. Si la dirección nueva está disponible, te enviamos un enlace de confirmación; tu correo actual sigue vigente hasta que lo confirmes.';
      }),
    );
    setEmailPending(false);
  }

  async function reauthWithGoogle() {
    setReauthPending(true);
    const origin = window.location.origin;
    try {
      const { url } = await api.startGoogleSignIn({
        callbackURL: `${origin}/profile?reauth=1`,
        newUserCallbackURL: `${origin}/profile?reauth=1`,
        errorCallbackURL: `${origin}/profile`,
      });
      if (!url) throw new Error('missing authorization url');
      window.location.assign(url);
    } catch {
      setEmailChange({ error: ERROR_MESSAGES.GOOGLE_UNAVAILABLE, fields: {} });
      setReauthPending(false);
    }
  }

  async function createPassword() {
    setPasswordPending(true);
    setPassword(IDLE);
    setPassword(
      await settle(async () => {
        await api.createPassword();
        return 'Revisa tu correo para continuar: te enviamos un enlace de un solo uso, válido por 1 hora.';
      }),
    );
    setPasswordPending(false);
  }

  async function linkGoogle() {
    setGooglePending(true);
    setGoogle(IDLE);
    try {
      const { url } = await api.startGoogleLink();
      window.location.assign(url);
    } catch (error) {
      setGoogle({
        error: isApiError(error)
          ? errorMessage(error)
          : ERROR_MESSAGES.GOOGLE_UNAVAILABLE,
        fields: {},
      });
      setGooglePending(false);
    }
  }

  async function unlinkGoogle() {
    setGooglePending(true);
    setGoogle(IDLE);
    setGoogle(
      await settle(async () => {
        await api.unlinkGoogle();
        refresh();
        return 'Google se desvinculó de tu cuenta.';
      }),
    );
    setGooglePending(false);
  }

  async function revokeSession(sessionId: string) {
    setSessionsOutcome(
      await settle(async () => {
        await api.revokeSession(sessionId);
        reloadSessions();
        return 'La sesión se cerró.';
      }),
    );
  }

  async function revokeOthers() {
    setSessionsOutcome(
      await settle(async () => {
        const { revoked } = await api.revokeOtherSessions();
        reloadSessions();
        return revoked === 1
          ? 'Se cerró 1 sesión.'
          : `Se cerraron ${revoked} sesiones.`;
      }),
    );
  }

  return (
    <div className="mx-auto grid w-full max-w-2xl gap-6">
      <h1 className="font-heading text-2xl font-semibold">Mi perfil</h1>
      <FormError>
        {oauthError ? oauthErrorMessage(oauthError) : undefined}
      </FormError>

      <SectionCard
        title="Datos personales"
        description={
          user.accountType === 'SUPPLIER'
            ? 'Tu nombre y el tipo de cuenta.'
            : 'Tu nombre y especialidad odontológica.'
        }
      >
        {specialties.status === 'loading' ? <PageLoading /> : null}
        {specialties.status === 'error' ? (
          <PageError
            message={errorMessage(specialties.error)}
            onRetry={reloadSpecialties}
          />
        ) : null}
        {specialties.status === 'ready' ? (
          <ProfileDetailsForm
            profile={user}
            specialties={specialties.data.specialties}
            pending={detailsPending}
            status={details.status}
            formError={details.error}
            fieldErrors={details.fields}
            onSubmit={saveDetails}
          />
        ) : null}
      </SectionCard>

      <SectionCard
        title="Correo electrónico"
        description="Cambiar tu correo requiere confirmar tu identidad."
      >
        <EmailChangeForm
          currentEmail={user.email}
          hasPassword={user.hasPassword}
          pending={emailPending}
          status={emailChange.status}
          formError={emailChange.error}
          fieldErrors={emailChange.fields}
          reauthNotice={
            reauthDone
              ? 'Confirmaste tu identidad con Google. Tienes 5 minutos para solicitar el cambio.'
              : undefined
          }
          reauthPending={reauthPending}
          onSubmit={requestEmailChange}
          onReauthGoogle={reauthWithGoogle}
        />
      </SectionCard>

      <SectionCard title="Contraseña">
        <PasswordPanel
          hasPassword={user.hasPassword}
          pending={passwordPending}
          status={password.status}
          formError={password.error}
          onCreate={createPassword}
        />
      </SectionCard>

      {googleConfigured || user.googleLinked || google.status ? (
        <SectionCard title="Google">
          <GooglePanel
            linked={user.googleLinked}
            hasPassword={user.hasPassword}
            pending={googlePending}
            status={google.status}
            formError={google.error}
            onLink={linkGoogle}
            onUnlink={unlinkGoogle}
          />
        </SectionCard>
      ) : null}

      <SectionCard
        title="Sesiones activas"
        description="Dispositivos donde tu cuenta tiene la sesión abierta."
      >
        <FormError>{sessionsOutcome.error}</FormError>
        <StatusMessage tone="success">{sessionsOutcome.status}</StatusMessage>
        {sessions.status === 'loading' ? <PageLoading /> : null}
        {sessions.status === 'error' ? (
          <PageError
            message={errorMessage(sessions.error)}
            onRetry={reloadSessions}
          />
        ) : null}
        {sessions.status === 'ready' ? (
          <SessionsTable
            sessions={sessions.data.sessions}
            onRevoke={revokeSession}
            onRevokeOthers={revokeOthers}
          />
        ) : null}
      </SectionCard>
    </div>
  );
}
