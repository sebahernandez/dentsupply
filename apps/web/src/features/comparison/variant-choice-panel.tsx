'use client';

import { useId, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ErrorAlert } from '@/features/lists/error-alert';
import { toActionError, type ActionError } from '@/features/lists/errors';
import type { VariantChoiceItem } from '@/lib/api/types';
import type { ComparisonControls } from './controls';

/**
 * Choice of acceptable variants of an item whose search brought several
 * (HU-044, HU-046). Until at least one is chosen the item takes part in no
 * strategy: choosing by price between variants would be an automatic clinical
 * equivalence. Choosing several means all of them are acceptable.
 */
export function VariantChoicePanel({
  entry,
  controls,
}: {
  entry: VariantChoiceItem;
  controls: ComparisonControls;
}) {
  const legendId = useId();
  const initial = entry.variants
    .filter((v) => v.chosen)
    .map((v) => v.variantId);
  const [selected, setSelected] = useState<string[]>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ActionError | null>(null);
  const gone = entry.choices.filter((choice) => !choice.available).length;
  const dirty =
    selected.length !== initial.length ||
    selected.some((id) => !initial.includes(id));

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (failure) {
      setError(toActionError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="grid gap-2 rounded-lg border border-amber-500/60 bg-amber-500/5 p-3"
      data-testid="variant-choice"
      data-required={entry.choiceRequired ? 'true' : 'false'}
    >
      <div className="flex flex-wrap items-center gap-2">
        <p id={legendId} className="text-sm font-medium">
          Elegir variante
        </p>
        {entry.choiceRequired ? (
          <Badge variant="destructive">Falta elegir</Badge>
        ) : (
          <Badge variant="secondary">Elegida</Badge>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Los resultados de este ítem traen más de una variante del producto (por
        ejemplo, distinto tono o tamaño). Marca las que aceptarías: las ofertas
        de las variantes que marques compiten entre sí. Mientras no elijas
        ninguna, el ítem no participa en la comparación.
      </p>
      <fieldset
        className="grid gap-1"
        aria-labelledby={legendId}
        disabled={busy}
      >
        {entry.variants.map((variant) => (
          <label
            key={variant.variantId}
            className="flex items-center gap-2 text-sm"
          >
            <input
              type="checkbox"
              checked={selected.includes(variant.variantId)}
              onChange={(event) =>
                setSelected((current) =>
                  event.target.checked
                    ? [...current, variant.variantId]
                    : current.filter((id) => id !== variant.variantId),
                )
              }
            />
            {variant.name}
          </label>
        ))}
      </fieldset>
      {gone > 0 ? (
        <p className="text-xs text-muted-foreground" data-testid="choice-gone">
          {gone === 1
            ? 'Una variante que elegiste ya no aparece en los resultados y no tiene efecto.'
            : `${gone} variantes que elegiste ya no aparecen en los resultados y no tienen efecto.`}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={busy || selected.length === 0 || !dirty}
          onClick={() =>
            void run(() => controls.chooseVariants(entry.itemId, selected))
          }
        >
          Guardar elección
        </Button>
        {entry.choices.length > 0 ? (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => void run(() => controls.clearVariants(entry.itemId))}
          >
            Quitar elección
          </Button>
        ) : null}
      </div>
      {error ? <ErrorAlert error={error} /> : null}
    </div>
  );
}
