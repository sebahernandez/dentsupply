'use client';

import Link from 'next/link';
import { useRef, type FormEvent, type ReactNode } from 'react';
import { FormError, TextField } from '@/components/form/fields';
import { SubmitButton } from '@/components/form/submit-button';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { useFocusFirstError } from '@/hooks/use-focus-first-error';

export interface SignInFormProps {
  pending: boolean;
  formError?: string;
  fieldErrors: Record<string, string>;
  onSubmit: (values: { email: string; password: string }) => void;
  /** Rendered under the error, e.g. the "resend verification" offer. */
  extra?: ReactNode;
  googleAvailable: boolean;
  googlePending: boolean;
  onGoogle: () => void;
}

export function SignInForm({
  pending,
  formError,
  fieldErrors,
  onSubmit,
  extra,
  googleAvailable,
  googlePending,
  onGoogle,
}: SignInFormProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const hasErrors = formError || Object.keys(fieldErrors).length > 0;
  useFocusFirstError(formRef, hasErrors ? { formError, fieldErrors } : null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    onSubmit({
      email: String(data.get('email') ?? ''),
      password: String(data.get('password') ?? ''),
    });
  }

  return (
    <div className="grid gap-4">
      <form
        ref={formRef}
        onSubmit={handleSubmit}
        noValidate
        className="grid gap-4"
      >
        <FormError>{formError}</FormError>
        {extra}
        <TextField
          name="email"
          type="email"
          label="Correo electrónico"
          autoComplete="email"
          error={fieldErrors.email}
        />
        <TextField
          name="password"
          type="password"
          label="Contraseña"
          autoComplete="current-password"
          error={fieldErrors.password}
        />
        <SubmitButton pending={pending} pendingLabel="Ingresando…">
          Ingresar
        </SubmitButton>
        <Link
          href="/forgot-password"
          className="text-sm text-muted-foreground underline underline-offset-4"
        >
          ¿Olvidaste tu contraseña?
        </Link>
      </form>
      {googleAvailable ? (
        <>
          <Separator />
          <Button
            type="button"
            variant="outline"
            onClick={onGoogle}
            disabled={googlePending}
          >
            {googlePending ? 'Redirigiendo a Google…' : 'Continuar con Google'}
          </Button>
        </>
      ) : null}
    </div>
  );
}
