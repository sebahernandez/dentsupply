'use client';

import { useRef, type FormEvent } from 'react';
import { FormError } from '@/components/form/fields';
import { SubmitButton } from '@/components/form/submit-button';
import { useFocusFirstError } from '@/hooks/use-focus-first-error';
import type { SpecialtyOption } from '@/lib/api/types';
import { AccountTypeFields, readAccountType } from './account-type-fields';

/**
 * Asks for the account type and, for a PROFESSIONAL, the dental specialty
 * (accounts created with Google, HU-008). Both are sent in one request.
 */
export function ProfileTypeForm({
  specialties,
  pending,
  formError,
  fieldErrors,
  onSubmit,
}: {
  specialties: SpecialtyOption[];
  pending: boolean;
  formError?: string;
  fieldErrors: Record<string, string>;
  onSubmit: (values: { accountType: string; specialty: string }) => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const hasErrors = formError || Object.keys(fieldErrors).length > 0;
  useFocusFirstError(formRef, hasErrors ? { formError, fieldErrors } : null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit(readAccountType(new FormData(event.currentTarget)));
  }

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      noValidate
      className="grid gap-4"
    >
      <FormError>{formError}</FormError>
      <AccountTypeFields
        specialties={specialties}
        errors={{
          accountType: fieldErrors.accountType,
          specialty: fieldErrors.specialty,
        }}
      />
      <SubmitButton pending={pending} pendingLabel="Guardando…">
        Continuar
      </SubmitButton>
    </form>
  );
}
