'use client';

import { useRef, type FormEvent } from 'react';
import { FormError, SelectField } from '@/components/form/fields';
import { SubmitButton } from '@/components/form/submit-button';
import { useFocusFirstError } from '@/hooks/use-focus-first-error';
import type { SpecialtyOption } from '@/lib/api/types';

/** Asks only for the dental specialty (Google-created accounts, HU-008). */
export function SpecialtyForm({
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
  onSubmit: (specialty: string) => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const hasErrors = formError || Object.keys(fieldErrors).length > 0;
  useFocusFirstError(formRef, hasErrors ? { formError, fieldErrors } : null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit(String(new FormData(event.currentTarget).get('specialty') ?? ''));
  }

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      noValidate
      className="grid gap-4"
    >
      <FormError>{formError}</FormError>
      <SelectField
        name="specialty"
        label="Especialidad"
        defaultValue=""
        error={fieldErrors.specialty}
      >
        <option value="">Selecciona tu especialidad</option>
        {specialties.map((specialty) => (
          <option key={specialty.key} value={specialty.key}>
            {specialty.label}
          </option>
        ))}
      </SelectField>
      <SubmitButton pending={pending} pendingLabel="Guardando…">
        Continuar
      </SubmitButton>
    </form>
  );
}
