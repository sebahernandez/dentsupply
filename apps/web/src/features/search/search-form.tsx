'use client';

import { useState, type FormEvent } from 'react';
import { TextField } from '@/components/form/fields';
import { Button } from '@/components/ui/button';
import { QUERY_HINT, validateQuery } from './search-params';

/**
 * The search box (HU-003). It checks the 2..200 useful-character rule before
 * asking the API, and shows what the API says if it still refuses the text.
 */
export function SearchForm({
  initialQuery = '',
  pending = false,
  apiError,
  onSubmit,
}: {
  initialQuery?: string;
  pending?: boolean;
  /** Validation error answered by the API (or found in the URL). */
  apiError?: string;
  onSubmit: (query: string) => void;
}) {
  const [text, setText] = useState(initialQuery);
  const [localError, setLocalError] = useState<string>();

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const problem = validateQuery(text);
    setLocalError(problem ?? undefined);
    if (!problem) onSubmit(text.trim());
  }

  return (
    <form
      role="search"
      aria-label="Buscar insumos"
      onSubmit={handleSubmit}
      noValidate
      className="grid w-full gap-2 sm:grid-cols-[1fr_auto] sm:items-start"
    >
      <TextField
        name="q"
        type="search"
        label="Buscar insumos"
        placeholder="Nombre, marca, código o atributos"
        autoComplete="off"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
          setLocalError(undefined);
        }}
        hint={QUERY_HINT}
        error={localError ?? apiError}
      />
      <Button
        type="submit"
        size="lg"
        disabled={pending}
        className="sm:mt-[1.375rem]"
      >
        {pending ? 'Buscando…' : 'Buscar'}
      </Button>
    </form>
  );
}
