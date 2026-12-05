'use client';

import { useId, useState } from 'react';
import { TextAreaField, TextField } from '@/components/form/fields';
import { Badge } from '@/components/ui/badge';
import { ErrorAlert } from '@/features/lists/error-alert';
import { CHANNEL_LABELS } from '@/features/search/labels';
import type { RfqDraft } from '@/lib/api/types';
import { formatDateTime } from '@/lib/format';
import { DraftChannelsPanel } from './draft-channels';
import { useDraftAutosave } from './use-draft-autosave';

const SAVE_TEXT = {
  idle: 'Los cambios se guardan solos.',
  saving: 'Guardando…',
  saved: 'Cambios guardados.',
  failed: 'No se pudieron guardar los últimos cambios.',
} as const;

/** The private note of the times the owner opened a channel (HU-049). */
export function OpensLog({ opens }: { opens: RfqDraft['opens'] }) {
  if (opens.length === 0) return null;
  return (
    <div className="grid gap-1" data-testid="opens-log">
      <p className="text-xs text-muted-foreground">
        Registro privado: solo tú lo ves y no se comparte con el proveedor. Solo
        anota que abriste el canal: no indica si el mensaje salió ni si llegó.
      </p>
      <ul className="grid gap-0.5 text-sm" aria-label="Aperturas del borrador">
        {opens.map((open, index) => (
          <li key={`${open.channel}-${open.openedAt}-${index}`}>
            abriste {CHANNEL_LABELS[open.channel]}
            {open.withoutText ? ' (sin texto)' : ''} el{' '}
            {formatDateTime(open.openedAt)}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * One draft request for a quote (HU-048, HU-049): editable subject and body
 * with autosave, the "la selección cambió" mark, and the channels to open it.
 * It never reads as sent: it is text the user opens and sends themselves.
 */
export function DraftCard({
  listId,
  runId,
  draft,
}: {
  listId: string;
  runId: string;
  draft: RfqDraft;
}) {
  const headingId = useId();
  const autosave = useDraftAutosave({
    listId,
    runId,
    draftId: draft.id,
    initial: { subject: draft.subject, body: draft.body },
  });
  const [opens, setOpens] = useState(draft.opens);
  return (
    <li
      className="grid gap-3 rounded-xl border p-4"
      data-testid="draft"
      data-supplier={draft.supplierName}
      aria-labelledby={headingId}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <h3 id={headingId} className="font-heading text-base font-medium">
          {draft.supplierName}
        </h3>
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="secondary">
            {draft.itemIds.length}{' '}
            {draft.itemIds.length === 1 ? 'ítem' : 'ítems'}
          </Badge>
          <Badge variant="outline" data-testid="draft-state">
            Borrador
          </Badge>
          {draft.selectionChanged ? (
            <Badge variant="destructive" data-testid="selection-changed">
              la selección cambió
            </Badge>
          ) : null}
        </div>
      </div>
      {draft.selectionChanged ? (
        <div
          className="grid gap-2 rounded-md border border-amber-500/60 bg-amber-500/10 p-2 text-sm"
          data-testid="selection-changed-note"
        >
          <p>
            Cambiaste la selección después de generar este texto. No lo
            sobrescribimos: sigue como lo dejaste. Con «Regenerar borradores»
            (arriba, pide confirmación) se pierden tus ediciones.
          </p>
        </div>
      ) : null}
      <TextField
        name={`subject-${draft.id}`}
        label="Asunto"
        value={autosave.subject}
        maxLength={998}
        onChange={(event) => autosave.setSubject(event.target.value)}
        onBlur={() => void autosave.flush()}
      />
      <TextAreaField
        name={`body-${draft.id}`}
        label="Mensaje"
        value={autosave.body}
        maxLength={20000}
        rows={12}
        className="font-mono"
        onChange={(event) => autosave.setBody(event.target.value)}
        onBlur={() => void autosave.flush()}
      />
      <p
        role="status"
        aria-live="polite"
        className="text-xs text-muted-foreground"
        data-testid="draft-save-status"
      >
        {SAVE_TEXT[autosave.state]}
      </p>
      {autosave.error ? <ErrorAlert error={autosave.error} /> : null}
      <OpensLog opens={opens} />
      <DraftChannelsPanel
        listId={listId}
        runId={runId}
        draftId={draft.id}
        getText={autosave.getText}
        flush={autosave.flush}
        onOpened={(updated) => setOpens(updated.opens)}
      />
    </li>
  );
}
