'use client';

import { useId, useState, type FormEvent } from 'react';
import { FormError, TextAreaField, TextField } from '@/components/form/fields';
import { SubmitButton } from '@/components/form/submit-button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ERROR_MESSAGES } from '@/lib/errors/messages';
import type { ActionError } from './errors';

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_PASTED_CHARS = 20_000;
export const ACCEPTED_FILES = '.xlsx,.csv,.pdf,.jpg,.jpeg,.png,.webp';

type Mode = 'file' | 'text';

/**
 * Upload of a list (HU-016): a file or pasted text, with an optional name.
 * Only the obvious limits are checked here; the API decides what is valid
 * (it checks the real content of the file).
 */
export function UploadForm({
  pending,
  error,
  fieldErrors = {},
  onUploadFile,
  onUploadText,
}: {
  pending: boolean;
  error: ActionError | null;
  fieldErrors?: Record<string, string>;
  onUploadFile: (file: File, name: string) => void;
  onUploadText: (text: string, name: string) => void;
}) {
  const [mode, setMode] = useState<Mode>('file');
  const [problem, setProblem] = useState<string>();
  const [textLength, setTextLength] = useState(0);
  const modeId = useId();

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const name = String(data.get('name') ?? '').trim();
    if (mode === 'file') {
      const input = event.currentTarget.elements.namedItem('file');
      const file = input instanceof HTMLInputElement ? input.files?.[0] : null;
      if (!file || file.size === 0) {
        setProblem('Elige el archivo de tu lista.');
        return;
      }
      if (file.size > MAX_FILE_BYTES) {
        setProblem(ERROR_MESSAGES.FILE_TOO_LARGE);
        return;
      }
      setProblem(undefined);
      onUploadFile(file, name);
      return;
    }
    const text = String(data.get('text') ?? '');
    if (text.trim() === '') {
      setProblem('Escribe o pega el texto de tu lista.');
      return;
    }
    if (text.length > MAX_PASTED_CHARS) {
      setProblem(ERROR_MESSAGES.TEXT_TOO_LONG);
      return;
    }
    setProblem(undefined);
    onUploadText(text, name);
  }

  return (
    <form
      onSubmit={handleSubmit}
      noValidate
      aria-label="Cargar una lista"
      className="grid gap-4 rounded-xl border p-4"
    >
      <h2 className="font-heading text-lg">Cargar una lista</h2>
      <p className="text-sm text-muted-foreground">
        Sube una planilla (XLSX, CSV), un PDF, una foto (JPG, PNG, WEBP) de
        hasta 10 MB, o pega el texto de tu lista (hasta 20.000 caracteres). Tu
        lista es privada: solo tú puedes verla.
      </p>
      <FormError>{error?.message}</FormError>
      {error?.reference ? (
        <p className="text-xs text-muted-foreground">
          Código de referencia:{' '}
          <code data-testid="error-reference">{error.reference}</code>
        </p>
      ) : null}
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">
          ¿Cómo quieres cargarla?
        </legend>
        <div className="flex flex-wrap gap-4 text-sm">
          {(
            [
              ['file', 'Subir un archivo'],
              ['text', 'Pegar texto'],
            ] as const
          ).map(([value, label]) => (
            <label key={value} className="flex items-center gap-2">
              <input
                type="radio"
                name={`mode-${modeId}`}
                value={value}
                checked={mode === value}
                onChange={() => {
                  setMode(value);
                  setProblem(undefined);
                }}
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      <TextField
        name="name"
        label="Nombre de la lista (opcional)"
        hint="Si lo dejas vacío usamos el nombre del archivo o «Lista del <fecha>»."
        error={fieldErrors.name}
        autoComplete="off"
      />
      {mode === 'file' ? (
        <div className="grid gap-1.5">
          <Label htmlFor={`${modeId}-file`}>Archivo</Label>
          <Input
            id={`${modeId}-file`}
            name="file"
            type="file"
            accept={ACCEPTED_FILES}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? `${modeId}-problem` : undefined}
          />
          {problem ? (
            <p id={`${modeId}-problem`} className="text-sm text-destructive">
              {problem}
            </p>
          ) : null}
        </div>
      ) : (
        <div className="grid gap-1.5">
          <TextAreaField
            name="text"
            label="Texto de la lista"
            hint={`Un ítem por línea, por ejemplo «3 x guantes nitrilo M». ${textLength.toLocaleString('es-CL')} de ${MAX_PASTED_CHARS.toLocaleString('es-CL')} caracteres.`}
            error={problem}
            rows={8}
            onChange={(event) =>
              setTextLength(event.currentTarget.value.length)
            }
          />
        </div>
      )}
      <SubmitButton
        pending={pending}
        pendingLabel="Subiendo…"
        className="w-fit"
      >
        Subir lista
      </SubmitButton>
    </form>
  );
}
