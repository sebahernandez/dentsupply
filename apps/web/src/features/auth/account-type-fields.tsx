'use client';

import { useState } from 'react';
import { SelectField } from '@/components/form/fields';
import type { AccountType, SpecialtyOption } from '@/lib/api/types';

export const ACCOUNT_TYPE_OPTIONS: { value: AccountType; label: string }[] = [
  { value: 'PROFESSIONAL', label: 'Soy profesional' },
  { value: 'SUPPLIER', label: 'Soy proveedor' },
];

/**
 * Account type choice (HU-007) plus the specialty, which only a PROFESSIONAL
 * has. Uncontrolled from the parent's point of view: both controls are named
 * `accountType` and `specialty` and are read from the form data on submit
 * (the specialty control is not rendered for a SUPPLIER, so it is not sent).
 */
export function AccountTypeFields({
  specialties,
  errors,
}: {
  specialties: SpecialtyOption[];
  errors: { accountType?: string; specialty?: string };
}) {
  const [type, setType] = useState<string>('');
  return (
    <>
      <SelectField
        name="accountType"
        label="Tipo de cuenta"
        value={type}
        onChange={(event) => setType(event.target.value)}
        error={errors.accountType}
        hint="No se puede cambiar después."
      >
        <option value="">Selecciona el tipo de cuenta</option>
        {ACCOUNT_TYPE_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </SelectField>
      {type === 'PROFESSIONAL' ? (
        <SelectField
          name="specialty"
          label="Especialidad"
          defaultValue=""
          error={errors.specialty}
        >
          <option value="">Selecciona tu especialidad</option>
          {specialties.map((specialty) => (
            <option key={specialty.key} value={specialty.key}>
              {specialty.label}
            </option>
          ))}
        </SelectField>
      ) : null}
    </>
  );
}

/** Reads the two controls of AccountTypeFields from a submitted form. */
export function readAccountType(data: FormData): {
  accountType: string;
  specialty: string;
} {
  return {
    accountType: String(data.get('accountType') ?? ''),
    specialty: String(data.get('specialty') ?? ''),
  };
}
