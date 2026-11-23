'use client';

import { useRef, type FormEvent } from 'react';
import { FormError, TextField } from '@/components/form/fields';
import { SubmitButton } from '@/components/form/submit-button';
import { useFocusFirstError } from '@/hooks/use-focus-first-error';

/** New password for reset and "create password" links (same API route). */
export function NewPasswordForm({
  pending,
  formError,
  fieldErrors,
  onSubmit,
}: {
  pending: boolean;
  formError?: string;
  fieldErrors: Record<string, string>;
  onSubmit: (newPassword: string) => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const hasErrors = formError || Object.keys(fieldErrors).length > 0;
  useFocusFirstError(formRef, hasErrors ? { formError, fieldErrors } : null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit(
      String(new FormData(event.currentTarget).get('newPassword') ?? ''),
    );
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
        name="newPassword"
        type="password"
        label="Nueva contraseña"
        autoComplete="new-password"
        hint="Entre 12 y 128 caracteres."
        error={fieldErrors.newPassword}
      />
      <SubmitButton pending={pending} pendingLabel="Guardando…">
        Guardar contraseña
      </SubmitButton>
    </form>
  );
}
