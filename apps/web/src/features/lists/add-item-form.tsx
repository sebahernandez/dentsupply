'use client';

import { useRef, useState, type FormEvent } from 'react';
import { FormError, TextField } from '@/components/form/fields';
import { SubmitButton } from '@/components/form/submit-button';
import { useFocusFirstError } from '@/hooks/use-focus-first-error';
import type { ItemFieldPatch } from '@/lib/api/types';
import type { ActionError } from './errors';

/** Adds an item by hand to a draft (HU-020): it has no origin evidence. */
export function AddItemForm({
  onAdd,
}: {
  /** Resolves with the failure, or null when the item was added. */
  onAdd: (patch: ItemFieldPatch) => Promise<{
    fields: Record<string, string>;
    form: ActionError | null;
  } | null>;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [pending, setPending] = useState(false);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [form, setForm] = useState<ActionError | null>(null);
  const [errors, setErrors] = useState<unknown>(null);
  useFocusFirstError(formRef, errors);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    const data = new FormData(element);
    const text = (name: string) => String(data.get(name) ?? '').trim();
    const patch: ItemFieldPatch = {
      description: text('description'),
      ...(text('quantity') ? { quantity: text('quantity') } : {}),
      ...(text('unit') ? { unit: text('unit') } : {}),
      ...(text('brand') ? { brand: text('brand') } : {}),
      ...(text('code') ? { code: text('code') } : {}),
    };
    setPending(true);
    const failure = await onAdd(patch);
    setPending(false);
    if (failure === null) {
      element.reset();
      setFields({});
      setForm(null);
      setErrors(null);
      return;
    }
    setFields(failure.fields);
    setForm(failure.form);
    setErrors({});
  }

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      noValidate
      aria-label="Agregar un ítem"
      className="grid gap-3 rounded-xl border p-4 sm:grid-cols-2"
    >
      <h2 className="font-heading text-lg sm:col-span-2">Agregar un ítem</h2>
      <div className="sm:col-span-2">
        <FormError>{form?.message}</FormError>
      </div>
      <div className="sm:col-span-2">
        <TextField
          name="description"
          label="Descripción"
          error={fields.description}
          autoComplete="off"
        />
      </div>
      <TextField
        name="quantity"
        label="Cantidad"
        inputMode="decimal"
        hint="Opcional. Mayor que 0 y hasta 100.000; se aceptan decimales."
        error={fields.quantity}
        autoComplete="off"
      />
      <TextField
        name="unit"
        label="Unidad"
        error={fields.unit}
        autoComplete="off"
      />
      <TextField
        name="brand"
        label="Marca"
        error={fields.brand}
        autoComplete="off"
      />
      <TextField
        name="code"
        label="Código"
        error={fields.code}
        autoComplete="off"
      />
      <SubmitButton
        pending={pending}
        pendingLabel="Agregando…"
        className="w-fit"
      >
        Agregar ítem
      </SubmitButton>
    </form>
  );
}
