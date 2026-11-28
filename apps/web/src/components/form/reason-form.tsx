'use client';

import { useRef, type FormEvent } from 'react';
import { FormError, TextAreaField } from '@/components/form/fields';
import { SubmitButton } from '@/components/form/submit-button';
import { useFocusFirstError } from '@/hooks/use-focus-first-error';
import { useFormAction } from '@/hooks/use-form-action';
import type { ComponentProps } from 'react';

/**
 * A form with one required free-text field (a reason, a note). It owns its
 * pending state and shows the API's own error; the text is cleared on
 * success and `onDone` lets the page refresh.
 */
export function ReasonForm({
  label,
  submitLabel,
  pendingLabel = 'Guardando…',
  hint,
  ariaLabel,
  variant,
  action,
  onDone,
}: {
  label: string;
  submitLabel: string;
  pendingLabel?: string;
  hint?: string;
  ariaLabel: string;
  variant?: ComponentProps<typeof SubmitButton>['variant'];
  action: (text: string) => Promise<unknown>;
  onDone?: () => void;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const { pending, formError, fieldErrors, run } = useFormAction(action);
  const field = Object.keys(fieldErrors)[0];
  const hasErrors = formError || field;
  useFocusFirstError(formRef, hasErrors ? { formError, fieldErrors } : null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const text = String(new FormData(form).get('text') ?? '');
    if (await run(text)) {
      form.reset();
      onDone?.();
    }
  }

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      noValidate
      aria-label={ariaLabel}
      className="grid gap-3"
    >
      <FormError>{formError}</FormError>
      <TextAreaField
        name="text"
        label={label}
        hint={hint}
        error={fieldErrors.reason ?? fieldErrors.note ?? fieldErrors.text}
      />
      <SubmitButton
        pending={pending}
        pendingLabel={pendingLabel}
        variant={variant}
        className="w-fit"
      >
        {submitLabel}
      </SubmitButton>
    </form>
  );
}
