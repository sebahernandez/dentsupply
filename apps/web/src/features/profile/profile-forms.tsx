'use client';

import Link from 'next/link';
import { useRef, type FormEvent } from 'react';
import {
  FormError,
  SelectField,
  StatusMessage,
  TextField,
} from '@/components/form/fields';
import { SubmitButton } from '@/components/form/submit-button';
import { Button } from '@/components/ui/button';
import { useFocusFirstError } from '@/hooks/use-focus-first-error';
import type { Profile, SpecialtyOption } from '@/lib/api/types';

interface FormStateProps {
  pending: boolean;
  status?: string;
  formError?: string;
  fieldErrors: Record<string, string>;
}

// --- Name and specialty (HU-011) ---------------------------------------

export function ProfileDetailsForm({
  profile,
  specialties,
  pending,
  status,
  formError,
  fieldErrors,
  onSubmit,
}: FormStateProps & {
  profile: Pick<Profile, 'name' | 'email' | 'specialty'> &
    Partial<Pick<Profile, 'accountType'>>;
  specialties: SpecialtyOption[];
  onSubmit: (values: { name: string; specialty: string }) => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const hasErrors = formError || Object.keys(fieldErrors).length > 0;
  useFocusFirstError(formRef, hasErrors ? { formError, fieldErrors } : null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    onSubmit({
      name: String(data.get('name') ?? ''),
      specialty: String(data.get('specialty') ?? ''),
    });
  }

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      noValidate
      className="grid gap-4"
    >
      <FormError>{formError}</FormError>
      <TextField
        name="name"
        label="Nombre"
        autoComplete="name"
        defaultValue={profile.name}
        error={fieldErrors.name}
      />
      {profile.accountType ? (
        <p className="text-sm text-muted-foreground" data-testid="account-type">
          Tipo de cuenta:{' '}
          <strong className="text-foreground">
            {profile.accountType === 'SUPPLIER' ? 'Proveedor' : 'Profesional'}
          </strong>{' '}
          (no se puede cambiar).
        </p>
      ) : null}
      {profile.accountType === 'SUPPLIER' ? null : (
        <SelectField
          name="specialty"
          label="Especialidad"
          defaultValue={profile.specialty ?? ''}
          error={fieldErrors.specialty}
        >
          <option value="">Selecciona tu especialidad</option>
          {specialties.map((specialty) => (
            <option key={specialty.key} value={specialty.key}>
              {specialty.label}
            </option>
          ))}
        </SelectField>
      )}
      <div className="flex items-center gap-3">
        <SubmitButton
          pending={pending}
          pendingLabel="Guardando…"
          className="w-fit"
        >
          Guardar cambios
        </SubmitButton>
      </div>
      <StatusMessage tone="success">{status}</StatusMessage>
    </form>
  );
}

// --- Email change (HU-011) ----------------------------------------------

export function EmailChangeForm({
  currentEmail,
  hasPassword,
  pending,
  status,
  formError,
  fieldErrors,
  reauthNotice,
  reauthPending,
  onSubmit,
  onReauthGoogle,
}: FormStateProps & {
  currentEmail: string;
  hasPassword: boolean;
  /** Shown after returning from a fresh Google sign-in. */
  reauthNotice?: string;
  reauthPending: boolean;
  onSubmit: (values: { newEmail: string; currentPassword: string }) => void;
  onReauthGoogle: () => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const hasErrors = formError || Object.keys(fieldErrors).length > 0;
  useFocusFirstError(formRef, hasErrors ? { formError, fieldErrors } : null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    onSubmit({
      newEmail: String(data.get('newEmail') ?? ''),
      currentPassword: String(data.get('currentPassword') ?? ''),
    });
  }

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      noValidate
      className="grid gap-4"
    >
      <p className="text-sm text-muted-foreground">
        Correo actual:{' '}
        <strong className="text-foreground">{currentEmail}</strong>. Seguirá
        vigente hasta que confirmes el nuevo con el enlace que te enviaremos.
      </p>
      <FormError>{formError}</FormError>
      <TextField
        name="newEmail"
        type="email"
        label="Nuevo correo electrónico"
        autoComplete="email"
        error={fieldErrors.newEmail}
      />
      {hasPassword ? (
        <TextField
          name="currentPassword"
          type="password"
          label="Contraseña actual"
          autoComplete="current-password"
          hint="La necesitamos para confirmar que eres tú."
          error={fieldErrors.currentPassword}
        />
      ) : (
        <div className="grid gap-2 rounded-lg border p-3 text-sm">
          <p>
            Tu cuenta ingresa con Google. Para confirmar tu identidad, vuelve a
            ingresar con Google (vale por 5 minutos) y luego solicita el cambio.
          </p>
          {reauthNotice ? (
            <p role="status" className="font-medium">
              {reauthNotice}
            </p>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-fit"
            onClick={onReauthGoogle}
            disabled={reauthPending}
          >
            {reauthPending
              ? 'Redirigiendo a Google…'
              : 'Confirmar identidad con Google'}
          </Button>
        </div>
      )}
      <SubmitButton
        pending={pending}
        pendingLabel="Enviando…"
        className="w-fit"
      >
        Solicitar cambio de correo
      </SubmitButton>
      <StatusMessage tone="success">{status}</StatusMessage>
    </form>
  );
}

// --- Password (HU-011) ------------------------------------------------

export function PasswordPanel({
  hasPassword,
  pending,
  status,
  formError,
  onCreate,
}: {
  hasPassword: boolean;
  pending: boolean;
  status?: string;
  formError?: string;
  onCreate: () => void;
}) {
  if (hasPassword) {
    return (
      <p className="text-sm text-muted-foreground">
        Tu cuenta tiene contraseña. Si quieres cambiarla, usa{' '}
        <Link
          href="/forgot-password"
          className="text-foreground underline underline-offset-4"
        >
          recuperar contraseña
        </Link>
        .
      </p>
    );
  }
  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted-foreground">
        Tu cuenta ingresa solo con Google. Crea una contraseña para tener otro
        método de acceso: te enviaremos un enlace a tu correo.
      </p>
      <FormError>{formError}</FormError>
      <Button
        type="button"
        onClick={onCreate}
        disabled={pending}
        className="w-fit"
      >
        {pending ? 'Enviando…' : 'Crear contraseña'}
      </Button>
      <StatusMessage tone="success">{status}</StatusMessage>
    </div>
  );
}

// --- Google link (HU-008, HU-011) ----------------------------------------

export function GooglePanel({
  linked,
  hasPassword,
  pending,
  status,
  formError,
  onLink,
  onUnlink,
}: {
  linked: boolean;
  hasPassword: boolean;
  pending: boolean;
  status?: string;
  formError?: string;
  onLink: () => void;
  onUnlink: () => void;
}) {
  return (
    <div className="grid gap-3">
      <FormError>{formError}</FormError>
      {linked ? (
        <>
          <p className="text-sm text-muted-foreground">
            Google está vinculado a tu cuenta y puedes ingresar con él.
          </p>
          {hasPassword ? null : (
            <p className="text-sm">
              Google es tu único método de acceso. Para poder desvincularlo,
              primero crea una contraseña.
            </p>
          )}
          <Button
            type="button"
            variant="outline"
            onClick={onUnlink}
            disabled={pending}
            className="w-fit"
          >
            {pending ? 'Procesando…' : 'Desvincular Google'}
          </Button>
        </>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Vincula Google para ingresar con un clic. Solo se vincula una cuenta
            de Google con el mismo correo que esta cuenta.
          </p>
          <Button
            type="button"
            onClick={onLink}
            disabled={pending}
            className="w-fit"
          >
            {pending ? 'Redirigiendo a Google…' : 'Vincular Google'}
          </Button>
        </>
      )}
      <StatusMessage tone="success">{status}</StatusMessage>
    </div>
  );
}
