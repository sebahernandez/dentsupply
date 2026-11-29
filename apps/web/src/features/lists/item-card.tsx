'use client';

import { useEffect, useRef, useState } from 'react';
import { TextField } from '@/components/form/fields';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import type { ItemFieldPatch, ListItemView } from '@/lib/api/types';
import { ErrorAlert } from './error-alert';
import type { ActionError } from './errors';
import type { ItemActions, ItemOutcome } from './item-actions';
import { ItemOrigin } from './item-evidence';
import {
  NO_BRAND,
  NO_CODE,
  NO_QUANTITY,
  NO_UNIT,
  displayQuantity,
} from './labels';
import { ReasonList } from './reason-list';

type Field = 'description' | 'quantity' | 'unit' | 'brand' | 'code';

const FIELD_LABELS: Record<Field, string> = {
  description: 'Descripción',
  quantity: 'Cantidad',
  unit: 'Unidad',
  brand: 'Marca',
  code: 'Código',
};

function savedValue(item: ListItemView, field: Field): string {
  if (field === 'quantity') return displayQuantity(item.quantity) ?? '';
  return item[field] ?? '';
}

function toPatch(field: Field, raw: string): ItemFieldPatch {
  const value = raw.trim();
  if (field === 'description' || field === 'quantity') {
    return { [field]: value };
  }
  return { [field]: value === '' ? null : value };
}

/** Read-only values of an item. Missing values are never filled in. */
function ItemValues({ item }: { item: ListItemView }) {
  const quantity = displayQuantity(item.quantity);
  return (
    <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-4">
      <Value label="Cantidad" value={quantity} empty={NO_QUANTITY} />
      <Value label="Unidad" value={item.unit} empty={NO_UNIT} />
      <Value label="Marca" value={item.brand} empty={NO_BRAND} />
      <Value label="Código" value={item.code} empty={NO_CODE} />
    </dl>
  );
}

function Value({
  label,
  value,
  empty,
}: {
  label: string;
  value: string | null;
  empty: string;
}) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={value === null ? 'text-muted-foreground' : undefined}>
        {value ?? empty}
      </dd>
    </div>
  );
}

/**
 * One item of a list. In a draft it is editable: every field saves by itself
 * when it loses focus, the original stays visible, and a change made from
 * another tab is reported instead of overwritten (HU-020).
 */
export function ItemCard({
  item,
  actions,
  editable,
}: {
  item: ListItemView;
  actions: ItemActions | null;
  /** False for a confirmed version or a failed list (read only). */
  editable: boolean;
}) {
  const canChange = editable && actions !== null && !item.deleted;
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved'>(
    'idle',
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<ActionError | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  // Saves of one item run one after another, each with the latest version.
  const versionRef = useRef(item.version);
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    versionRef.current = item.version;
  }, [item.version]);

  function settle(outcome: ItemOutcome, attempted?: string): boolean {
    if (outcome.ok) {
      versionRef.current = outcome.item.version;
      setError(null);
      setConflict(null);
      return true;
    }
    if (outcome.kind === 'fields') setFieldErrors(outcome.fields);
    else if (outcome.kind === 'conflict') {
      if (outcome.current) versionRef.current = outcome.current.version;
      setConflict(attempted ?? '');
      setResetKey((value) => value + 1);
    } else setError(outcome.error);
    return false;
  }

  function saveField(field: Field, raw: string) {
    if (!actions) return;
    if (raw.trim() === savedValue(item, field)) return;
    chain.current = chain.current.then(async () => {
      setSaveState('saving');
      const outcome = await actions.save(
        item,
        versionRef.current,
        toPatch(field, raw),
      );
      const ok = settle(outcome, `${FIELD_LABELS[field]}: «${raw.trim()}»`);
      if (ok) {
        setFieldErrors((current) =>
          Object.fromEntries(
            Object.entries(current).filter(([name]) => name !== field),
          ),
        );
      }
      setSaveState(ok ? 'saved' : 'idle');
    });
  }

  async function run(action: (version: number) => Promise<ItemOutcome>) {
    if (!actions) return;
    setBusy(true);
    await chain.current;
    const outcome = await action(versionRef.current);
    if (settle(outcome, '')) {
      setFieldErrors({});
      setResetKey((value) => value + 1);
    }
    setBusy(false);
  }

  const heading = item.description || 'Sin descripción';
  return (
    <li
      id={`item-${item.id}`}
      className="grid gap-2.5 rounded-xl border p-3 data-[review=true]:border-amber-500/70 data-[deleted=true]:opacity-70"
      data-testid="list-item"
      data-review={item.needsReview}
      data-deleted={item.deleted}
      data-position={item.position}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3
          className={
            item.description
              ? 'font-medium break-words'
              : 'font-medium break-words text-muted-foreground'
          }
        >
          <span className="mr-2 text-xs font-normal text-muted-foreground">
            #{item.position}
          </span>
          {item.deleted ? <s>{heading}</s> : heading}
        </h3>
        <div className="flex flex-wrap gap-1.5">
          {item.source === 'MANUAL' ? (
            <Badge variant="outline">Agregado a mano</Badge>
          ) : null}
          {item.deleted ? <Badge variant="secondary">Eliminado</Badge> : null}
          {item.needsReview ? (
            <Badge variant="destructive" data-testid="needs-review-badge">
              Requiere revisión
            </Badge>
          ) : null}
        </div>
      </div>

      {!item.deleted ? (
        <ReasonList
          reasons={item.reasons}
          position={item.position}
          busy={busy}
          onConfirm={
            canChange && actions
              ? (reason) =>
                  void run((version) =>
                    actions.confirmReason(item, reason.code, version),
                  )
              : undefined
          }
        />
      ) : null}

      {editing && canChange ? (
        <fieldset
          key={resetKey}
          className="grid gap-3 sm:grid-cols-2"
          aria-label={`Editar el ítem ${item.position}`}
        >
          <div className="sm:col-span-2">
            <TextField
              name="description"
              label="Descripción"
              defaultValue={item.description}
              error={fieldErrors.description}
              onBlur={(event) =>
                saveField('description', event.currentTarget.value)
              }
            />
          </div>
          <TextField
            name="quantity"
            label="Cantidad"
            inputMode="decimal"
            defaultValue={savedValue(item, 'quantity')}
            hint="Mayor que 0 y hasta 100.000. Se aceptan decimales, por ejemplo 0,5."
            error={fieldErrors.quantity}
            onBlur={(event) => saveField('quantity', event.currentTarget.value)}
          />
          <TextField
            name="unit"
            label="Unidad"
            defaultValue={savedValue(item, 'unit')}
            error={fieldErrors.unit}
            onBlur={(event) => saveField('unit', event.currentTarget.value)}
          />
          <TextField
            name="brand"
            label="Marca"
            defaultValue={savedValue(item, 'brand')}
            error={fieldErrors.brand}
            onBlur={(event) => saveField('brand', event.currentTarget.value)}
          />
          <TextField
            name="code"
            label="Código"
            defaultValue={savedValue(item, 'code')}
            error={fieldErrors.code}
            onBlur={(event) => saveField('code', event.currentTarget.value)}
          />
        </fieldset>
      ) : (
        <ItemValues item={item} />
      )}

      <div role="status" aria-live="polite" className="text-xs">
        {saveState === 'saving' ? 'Guardando…' : null}
        {saveState === 'saved' ? (
          <span data-testid="item-saved">Cambios guardados</span>
        ) : null}
      </div>
      {conflict !== null ? (
        <Alert role="alert" data-testid="item-conflict">
          <AlertDescription>
            Este ítem cambió en otra pestaña o ventana, así que no guardamos tu
            cambio{conflict ? ` (${conflict})` : ''}. Ahora ves su versión
            actual: revísala y vuelve a aplicar tu cambio si todavía lo
            necesitas.
          </AlertDescription>
        </Alert>
      ) : null}
      {error ? <ErrorAlert error={error} /> : null}

      <ItemOrigin item={item} />

      {actions && editable ? (
        <div className="flex flex-wrap gap-2">
          {canChange ? (
            <Button
              size="sm"
              variant="outline"
              aria-pressed={editing}
              onClick={() => setEditing((value) => !value)}
              aria-label={
                editing
                  ? `Terminar de editar el ítem ${item.position}`
                  : `Editar el ítem ${item.position}`
              }
            >
              {editing ? 'Listo' : 'Editar'}
            </Button>
          ) : null}
          {canChange && item.original ? (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void run((v) => actions.revert(item, v))}
              aria-label={`Restaurar el original del ítem ${item.position}`}
            >
              Restaurar original
            </Button>
          ) : null}
          {item.deleted ? (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => void run((v) => actions.restore(item, v))}
              aria-label={`Restaurar el ítem ${item.position}`}
            >
              Restaurar ítem
            </Button>
          ) : (
            <Button
              size="sm"
              variant="destructive"
              disabled={busy}
              onClick={() => void run((v) => actions.remove(item, v))}
              aria-label={`Eliminar el ítem ${item.position}`}
            >
              Eliminar
            </Button>
          )}
        </div>
      ) : null}
    </li>
  );
}
