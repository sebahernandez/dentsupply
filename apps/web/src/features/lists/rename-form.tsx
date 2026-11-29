'use client';

import { useRef, useState, type FormEvent } from 'react';
import { TextField } from '@/components/form/fields';
import { Button } from '@/components/ui/button';

/** The list's name with an inline rename (HU-022). */
export function ListName({
  name,
  canRename,
  onRename,
}: {
  name: string;
  canRename: boolean;
  /** Resolves with an error message, or null when the name was saved. */
  onRename: (name: string) => Promise<string | null>;
}) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, setPending] = useState(false);
  const renameRef = useRef<HTMLButtonElement>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get('name') ?? '');
    setPending(true);
    const failure = await onRename(value);
    setPending(false);
    if (failure) {
      setError(failure);
      return;
    }
    setError(undefined);
    setEditing(false);
    requestAnimationFrame(() => renameRef.current?.focus());
  }

  if (!editing) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-heading text-2xl font-semibold break-words">
          {name}
        </h1>
        {canRename ? (
          <Button
            ref={renameRef}
            size="sm"
            variant="outline"
            onClick={() => setEditing(true)}
            aria-label={`Renombrar la lista «${name}»`}
          >
            Renombrar
          </Button>
        ) : null}
      </div>
    );
  }
  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      aria-label="Renombrar la lista"
      className="flex flex-wrap items-end gap-2"
    >
      <TextField
        name="name"
        label="Nombre de la lista"
        defaultValue={name}
        error={error}
        autoFocus
        autoComplete="off"
      />
      <Button type="submit" size="sm" disabled={pending}>
        {pending ? 'Guardando…' : 'Guardar nombre'}
      </Button>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => {
          setEditing(false);
          setError(undefined);
        }}
      >
        Cancelar
      </Button>
    </form>
  );
}
