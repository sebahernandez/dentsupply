'use client';

import { useRef, type FormEvent } from 'react';
import { FormError, StatusMessage, TextField } from '@/components/form/fields';
import { SubmitButton } from '@/components/form/submit-button';
import { useFocusFirstError } from '@/hooks/use-focus-first-error';

/** Asks for an email and requests a new link for it (verification or reset). */
export function EmailRequestForm({
  submitLabel,
  pendingLabel,
  pending,
  status,
  formError,
  fieldErrors,
  onSubmit,
}: {
  submitLabel: string;
  pendingLabel: string;
  pending: boolean;
  status?: string;
  formError?: string;
  fieldErrors: Record<string, string>;
  onSubmit: (email: string) => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const hasErrors = formError || Object.keys(fieldErrors).length > 0;
  useFocusFirstError(formRef, hasErrors ? { formError, fieldErrors } : null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit(String(new FormData(event.currentTarget).get('email') ?? ''));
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
        name="email"
        type="email"
        label="Correo electrónico"
        autoComplete="email"
        error={fieldErrors.email}
      />
      <SubmitButton pending={pending} pendingLabel={pendingLabel}>
        {submitLabel}
      </SubmitButton>
      <StatusMessage>{status}</StatusMessage>
    </form>
  );
}
