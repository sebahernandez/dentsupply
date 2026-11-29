import { Button } from '@/components/ui/button';
import type { ItemReasonView } from '@/lib/api/types';

function ReasonDetail({ reason }: { reason: ItemReasonView }) {
  const detail = reason.detail;
  if (!detail) return null;
  if (detail.originalText) {
    return (
      <span className="text-xs text-muted-foreground">
        {' '}
        Texto original: «{detail.originalText}»
      </span>
    );
  }
  if (detail.words && detail.words.length > 0) {
    return (
      <span className="text-xs text-muted-foreground">
        {' '}
        Palabras dudosas:{' '}
        {detail.words.map((word) => `«${word.text}»`).join(', ')}
      </span>
    );
  }
  if (detail.duplicateOfPositions && detail.duplicateOfPositions.length > 0) {
    return (
      <span className="text-xs text-muted-foreground">
        {' '}
        Se parece al ítem {detail.duplicateOfPositions.join(', ')}
      </span>
    );
  }
  return null;
}

/**
 * The reasons an item is flagged, in plain language (HU-019). An open reason
 * can be closed by the owner as correct without editing the item (HU-020).
 */
export function ReasonList({
  reasons,
  position,
  onConfirm,
  busy,
}: {
  reasons: ItemReasonView[];
  position: number;
  /** Undefined when the item cannot be changed. */
  onConfirm?: (reason: ItemReasonView) => void;
  busy?: boolean;
}) {
  const open = reasons.filter((reason) => reason.status === 'OPEN');
  const resolved = reasons.filter((reason) => reason.status === 'RESOLVED');
  if (open.length === 0 && resolved.length === 0) return null;
  return (
    <div className="grid gap-1.5">
      {open.length > 0 ? (
        <ul
          className="grid gap-1.5"
          aria-label={`Motivos de revisión del ítem ${position}`}
        >
          {open.map((reason) => (
            <li
              key={reason.code}
              className="flex flex-wrap items-center gap-2 rounded-md border border-amber-500/60 bg-amber-500/10 px-2 py-1 text-sm"
              data-testid="open-reason"
              data-code={reason.code}
            >
              <span>
                <span className="font-medium">{reason.message}</span>
                <ReasonDetail reason={reason} />
              </span>
              {onConfirm ? (
                <Button
                  size="xs"
                  variant="outline"
                  disabled={busy}
                  onClick={() => onConfirm(reason)}
                  aria-label={`Está bien así: ${reason.message} (ítem ${position})`}
                >
                  Está bien así
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {resolved.length > 0 ? (
        <ul
          className="text-xs text-muted-foreground"
          aria-label={`Motivos resueltos del ítem ${position}`}
        >
          {resolved.map((reason) => (
            <li key={reason.code} data-testid="resolved-reason">
              Resuelto: {reason.message}
              {reason.resolution === 'CONFIRMED_OK'
                ? ' (confirmado como correcto)'
                : ' (corregido)'}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
