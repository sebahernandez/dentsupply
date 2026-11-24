'use client';

import { useId, type KeyboardEvent } from 'react';
import { PageLoading } from '@/components/layout/page-states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { VariantOption } from '@/lib/api/types';
import { fieldLabel } from './labels';

/** "Tono: A2, Contenido por unidad: 4 g" from the variant's attributes. */
export function describeAttributes(attributes: Record<string, unknown>) {
  return Object.entries(attributes)
    .map(([key, value]) => {
      const text =
        typeof value === 'object' && value !== null && 'amount' in value
          ? `${String((value as { amount: unknown }).amount)} ${String(
              (value as { unit?: unknown }).unit ?? '',
            )
              .toLowerCase()
              .trim()}`
          : String(value);
      return `${fieldLabel(key)}: ${text}`;
    })
    .join(', ');
}

export interface VariantPickerProps {
  variants: VariantOption[];
  status: 'loading' | 'ready' | 'error';
  query: string;
  onQueryChange: (query: string) => void;
  onSearch: () => void;
  selectedId: string;
  onSelect: (variantId: string) => void;
  error?: string;
  disabled?: boolean;
}

/** Search + radio list of the active canonical variants. */
export function VariantPicker({
  variants,
  status,
  query,
  onQueryChange,
  onSearch,
  selectedId,
  onSelect,
  error,
  disabled,
}: VariantPickerProps) {
  const id = useId();
  const groupName = `${id}-variant`;

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    // Enter searches; it must not submit the surrounding correction form.
    if (event.key === 'Enter') {
      event.preventDefault();
      onSearch();
    }
  }

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-end gap-2">
        <div className="grid flex-1 gap-1.5">
          <Label htmlFor={`${id}-search`}>Buscar variante canónica</Label>
          <Input
            id={`${id}-search`}
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Clave o nombre del producto"
            disabled={disabled}
          />
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={onSearch}
          disabled={disabled}
        >
          Buscar
        </Button>
      </div>
      <div aria-live="polite">
        {status === 'loading' ? (
          <PageLoading label="Buscando variantes…" />
        ) : null}
        {status === 'error' ? (
          <p className="text-sm text-destructive">
            No pudimos cargar las variantes. Inténtalo de nuevo.
          </p>
        ) : null}
        {status === 'ready' && variants.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No hay variantes vigentes que coincidan con la búsqueda.
          </p>
        ) : null}
      </div>
      {variants.length > 0 ? (
        <fieldset className="grid max-h-64 gap-1 overflow-auto rounded-lg border p-2">
          <legend className="px-1 text-sm font-medium">
            Variante canónica
          </legend>
          {variants.map((variant) => (
            <label
              key={variant.id}
              className="flex cursor-pointer items-start gap-2 rounded-md p-1.5 text-sm hover:bg-muted"
            >
              <input
                type="radio"
                name={groupName}
                value={variant.id}
                checked={selectedId === variant.id}
                onChange={() => onSelect(variant.id)}
                disabled={disabled}
                className="mt-1"
              />
              <span className="grid gap-0.5">
                <span className="font-medium">{variant.key}</span>
                <span className="text-xs text-muted-foreground">
                  {variant.product.name} · {variant.product.brand} ·{' '}
                  {describeAttributes(variant.attributes)}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
      ) : null}
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}
