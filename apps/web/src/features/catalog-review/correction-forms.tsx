'use client';

import { useRef, useState, type FormEvent } from 'react';
import {
  FormError,
  SelectField,
  TextAreaField,
  TextField,
} from '@/components/form/fields';
import { SubmitButton } from '@/components/form/submit-button';
import { Button } from '@/components/ui/button';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { useFocusFirstError } from '@/hooks/use-focus-first-error';
import type {
  BaseUnit,
  NormalizationCorrectionInput,
  NormalizationReason,
  ReviewReasonItem,
} from '@/lib/api/types';
import { REASON_LABELS, UNIT_LABELS } from './labels';
import { VariantPicker, type VariantPickerProps } from './variant-picker';

const REASON_HINT =
  'Obligatorio. Queda registrado en la auditoría junto con tu nombre y la fecha.';
const NORMALIZATION_REASONS: NormalizationReason[] = [
  'UNKNOWN_PACK_SIZE',
  'AMBIGUOUS_PRESENTATION',
  'AMBIGUOUS_PRICE',
];

export interface FormState {
  pending: boolean;
  formError?: string;
  fieldErrors: Record<string, string>;
}

function useErrorFocus(state: Pick<FormState, 'formError' | 'fieldErrors'>) {
  const formRef = useRef<HTMLFormElement>(null);
  const hasErrors =
    state.formError || Object.keys(state.fieldErrors).length > 0;
  useFocusFirstError(
    formRef,
    hasErrors
      ? { formError: state.formError, fieldErrors: state.fieldErrors }
      : null,
  );
  return formRef;
}

// --- Correct the link -------------------------------------------------------

export type LinkSubmission =
  | { variantId: string; level: 'EXACT' | 'POSSIBLE'; reason: string }
  | { variantId: null; reason: string };

export function LinkCorrectionForm({
  picker,
  onSubmit,
  ...state
}: FormState & {
  picker: Omit<VariantPickerProps, 'selectedId' | 'onSelect' | 'error'>;
  onSubmit: (input: LinkSubmission) => void;
}) {
  const formRef = useErrorFocus(state);
  const [mode, setMode] = useState<'LINK' | 'UNCLASSIFIED'>('LINK');
  const [variantId, setVariantId] = useState('');
  const [level, setLevel] = useState<'EXACT' | 'POSSIBLE'>('EXACT');
  const [localError, setLocalError] = useState<string>();

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const reason = String(
      new FormData(event.currentTarget).get('reason') ?? '',
    );
    if (mode === 'UNCLASSIFIED') {
      setLocalError(undefined);
      onSubmit({ variantId: null, reason });
      return;
    }
    if (!variantId) {
      setLocalError('Elige la variante a la que se asociará la publicación.');
      return;
    }
    setLocalError(undefined);
    onSubmit({ variantId, level, reason });
  }

  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      noValidate
      className="grid gap-4"
      aria-label="Corregir asociación"
    >
      <FormError>{state.formError}</FormError>
      <fieldset className="grid gap-2">
        <legend className="text-sm font-medium">Decisión</legend>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="radio"
            name="mode"
            checked={mode === 'LINK'}
            onChange={() => setMode('LINK')}
          />
          Asociar a una variante canónica
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="radio"
            name="mode"
            checked={mode === 'UNCLASSIFIED'}
            onChange={() => setMode('UNCLASSIFIED')}
          />
          Marcar como sin clasificar (sin canónico)
        </label>
      </fieldset>
      {mode === 'LINK' ? (
        <>
          <VariantPicker
            {...picker}
            selectedId={variantId}
            onSelect={(id) => {
              setVariantId(id);
              setLocalError(undefined);
            }}
            error={localError ?? state.fieldErrors.variantId}
          />
          <SelectField
            name="level"
            label="Nivel de coincidencia"
            hint="Exacta: la publicación es esa variante. Posible: parece serlo, pero falta confirmar algún atributo."
            value={level}
            onChange={(event) =>
              setLevel(event.target.value === 'POSSIBLE' ? 'POSSIBLE' : 'EXACT')
            }
            error={state.fieldErrors.level}
          >
            <option value="EXACT">Exacta</option>
            <option value="POSSIBLE">Posible</option>
          </SelectField>
        </>
      ) : null}
      <TextAreaField
        name="reason"
        label="Motivo de la corrección"
        hint={REASON_HINT}
        error={state.fieldErrors.reason}
      />
      <SubmitButton
        pending={state.pending}
        pendingLabel="Guardando…"
        className="w-fit"
      >
        Guardar asociación
      </SubmitButton>
    </form>
  );
}

// --- Correct the normalization ---------------------------------------------

export function NormalizationCorrectionForm({
  openReasons,
  onSubmit,
  ...state
}: FormState & {
  openReasons: ReviewReasonItem[];
  onSubmit: (input: NormalizationCorrectionInput) => void;
}) {
  const formRef = useErrorFocus(state);
  const [localErrors, setLocalErrors] = useState<Record<string, string>>({});
  const resolvable = NORMALIZATION_REASONS.filter((code) =>
    openReasons.some((reason) => reason.code === code),
  );

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? '').trim();
    const input: NormalizationCorrectionInput = {
      reason: String(data.get('reason') ?? ''),
    };
    const errors: Record<string, string> = {};

    const units = text('unitsPerPack');
    if (units) {
      if (/^\d+$/.test(units)) input.unitsPerPack = Number(units);
      else errors.unitsPerPack = 'Ingresa un número entero, por ejemplo 12.';
    }
    if (text('packType')) input.packType = text('packType');
    if (text('unitType')) input.unitType = text('unitType');
    if (text('contentAmount')) {
      input.content = {
        amount: text('contentAmount'),
        unit: text('contentUnit') as BaseUnit,
      };
    }
    if (text('brandSlug')) input.brandSlug = text('brandSlug');
    const resolves = data
      .getAll('resolves')
      .map(String)
      .filter((code): code is NormalizationReason =>
        NORMALIZATION_REASONS.includes(code as NormalizationReason),
      );
    if (resolves.length > 0) input.resolves = resolves;

    setLocalErrors(errors);
    if (Object.keys(errors).length === 0) onSubmit(input);
  }

  const errors = { ...state.fieldErrors, ...localErrors };
  return (
    <form
      ref={formRef}
      onSubmit={handleSubmit}
      noValidate
      className="grid gap-4"
      aria-label="Corregir normalización"
    >
      <FormError>{state.formError}</FormError>
      <p className="text-sm text-muted-foreground">
        Completa solo lo que quieras corregir. La corrección prevalece sobre la
        normalización automática; el contenido original no cambia.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField
          name="unitsPerPack"
          label="Unidades por envase"
          inputMode="numeric"
          error={errors.unitsPerPack}
        />
        <TextField
          name="packType"
          label="Tipo de envase"
          hint="Por ejemplo: caja, blíster, jeringa."
          error={errors.packType}
        />
        <TextField
          name="unitType"
          label="Tipo de unidad"
          hint="Por ejemplo: carpule, jeringa."
          error={errors.unitType}
        />
        <TextField
          name="brandSlug"
          label="Marca (clave del diccionario)"
          hint="Por ejemplo: marca-ejemplo-a."
          error={errors.brandSlug}
        />
        <TextField
          name="contentAmount"
          label="Contenido por unidad"
          hint="Decimal con punto, por ejemplo 1.8."
          inputMode="decimal"
          error={errors['content.amount']}
        />
        <SelectField
          name="contentUnit"
          label="Unidad del contenido"
          defaultValue="G"
          error={errors['content.unit']}
        >
          {(Object.keys(UNIT_LABELS) as BaseUnit[]).map((unit) => (
            <option key={unit} value={unit}>
              {UNIT_LABELS[unit]}
            </option>
          ))}
        </SelectField>
      </div>
      {resolvable.length > 0 ? (
        <fieldset className="grid gap-2">
          <legend className="text-sm font-medium">
            Marcar motivos como resueltos
          </legend>
          {resolvable.map((code) => (
            <label key={code} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="resolves" value={code} />
              {REASON_LABELS[code]}
            </label>
          ))}
        </fieldset>
      ) : null}
      <TextAreaField
        name="reason"
        label="Motivo de la corrección"
        hint={REASON_HINT}
        error={errors.reason}
      />
      <SubmitButton
        pending={state.pending}
        pendingLabel="Guardando…"
        className="w-fit"
      >
        Guardar normalización
      </SubmitButton>
    </form>
  );
}

// --- Revert a manual decision ----------------------------------------------

/**
 * Asks for confirmation and a mandatory reason before reverting a manual
 * decision. The dialog stays open on failure and shows the API's answer.
 */
export function RevertButton({
  label,
  title,
  description,
  disabled,
  disabledHint,
  error,
  reasonError,
  onConfirm,
}: {
  label: string;
  title: string;
  description: string;
  disabled?: boolean;
  disabledHint?: string;
  error?: string;
  reasonError?: string;
  /** Resolves true when the reversion was saved (closes the dialog). */
  onConfirm: (reason: string) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);

  async function confirm() {
    setPending(true);
    try {
      if (await onConfirm(reason)) {
        setOpen(false);
        setReason('');
      }
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="grid gap-1">
      <AlertDialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) setReason('');
        }}
      >
        <AlertDialogTrigger
          render={<Button variant="outline" size="sm" disabled={disabled} />}
        >
          {label}
        </AlertDialogTrigger>
        <AlertDialogContent size="default" className="sm:max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle>{title}</AlertDialogTitle>
            <AlertDialogDescription>{description}</AlertDialogDescription>
          </AlertDialogHeader>
          <FormError>{error}</FormError>
          <TextAreaField
            name="revert-reason"
            label="Motivo de la reversión"
            hint={REASON_HINT}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            error={reasonError}
          />
          <AlertDialogFooter>
            <AlertDialogCancel disabled={pending}>Cancelar</AlertDialogCancel>
            <Button variant="destructive" onClick={confirm} disabled={pending}>
              {pending ? 'Revirtiendo…' : 'Revertir decisión'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {disabled && disabledHint ? (
        <p className="text-xs text-muted-foreground">{disabledHint}</p>
      ) : null}
    </div>
  );
}
