'use client';

import Link from 'next/link';
import { useRef, type FormEvent } from 'react';
import { FormError, SelectField, TextField } from '@/components/form/fields';
import { SubmitButton } from '@/components/form/submit-button';
import { useFocusFirstError } from '@/hooks/use-focus-first-error';
import type { SpecialtyOption } from '@/lib/api/types';

export interface SignUpValues {
  name: string;
  email: string;
  specialty: string;
  password: string;
}

export interface SignUpFormProps {
  specialties: SpecialtyOption[];
  pending: boolean;
  formError?: string;
  fieldErrors: Record<string, string>;
  onSubmit: (values: SignUpValues) => void;
}

export function SignUpForm({
  specialties,
  pending,
  formError,
  fieldErrors,
  onSubmit,
}: SignUpFormProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const hasErrors = formError || Object.keys(fieldErrors).length > 0;
  useFocusFirstError(formRef, hasErrors ? { formError, fieldErrors } : null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    onSubmit({
      name: String(data.get('name') ?? ''),
      email: String(data.get('email') ?? ''),
      specialty: String(data.get('specialty') ?? ''),
      password: String(data.get('password') ?? ''),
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
        error={fieldErrors.name}
      />
      <TextField
        name="email"
        type="email"
        label="Correo electrónico"
        autoComplete="email"
        error={fieldErrors.email}
      />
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
      <TextField
        name="password"
        type="password"
        label="Contraseña"
        autoComplete="new-password"
        hint="Entre 12 y 128 caracteres. Puedes usar una frase fácil de recordar."
        error={fieldErrors.password}
      />
      <SubmitButton pending={pending} pendingLabel="Creando cuenta…">
        Crear cuenta
      </SubmitButton>
    </form>
  );
}

export function SignUpFooter({ signInHref }: { signInHref: string }) {
  return (
    <p>
      ¿Ya tienes cuenta?{' '}
      <Link
        className="text-foreground underline underline-offset-4"
        href={signInHref}
      >
        Inicia sesión
      </Link>
    </p>
  );
}
