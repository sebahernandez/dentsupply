import { Button } from '@/components/ui/button';
import type { ListNotice, ListWarningView } from '@/lib/api/types';

/**
 * Parts of the document that could not be read (HU-023). Each one blocks the
 * confirmation until the owner resolves it.
 */
export function WarningsPanel({
  warnings,
  busyId,
  onResolve,
}: {
  warnings: ListWarningView[];
  busyId: string | null;
  /** Undefined when the list cannot be changed. */
  onResolve?: (warning: ListWarningView) => void;
}) {
  if (warnings.length === 0) return null;
  return (
    <section
      className="grid gap-2 rounded-xl border border-amber-500/60 bg-amber-500/10 p-4"
      aria-labelledby="warnings-heading"
      data-testid="warnings"
    >
      <h2 id="warnings-heading" className="font-heading text-base">
        Partes del documento que no pudimos leer
      </h2>
      <p className="text-sm text-muted-foreground">
        Conservamos los ítems de las partes legibles. Cada aviso pendiente
        impide confirmar la lista hasta que lo resuelvas: revisa el documento
        original, agrega a mano lo que falte y márcalo como resuelto.
      </p>
      <ul className="grid gap-2" aria-label="Avisos del documento">
        {warnings.map((warning) => (
          <li
            key={warning.id}
            className="flex flex-wrap items-center gap-3 text-sm"
            data-testid="warning"
            data-resolved={warning.resolved}
          >
            <span className={warning.resolved ? 'line-through' : 'font-medium'}>
              {warning.message}
            </span>
            {warning.resolved ? (
              <span className="text-xs text-muted-foreground">Resuelto</span>
            ) : onResolve ? (
              <Button
                size="xs"
                variant="outline"
                disabled={busyId === warning.id}
                onClick={() => onResolve(warning)}
                aria-label={`Marcar como resuelto: ${warning.message}`}
              >
                Marcar como resuelto
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Sheets of a spreadsheet that were not read (HU-018). */
export function NoticesPanel({ notices }: { notices: ListNotice[] }) {
  if (notices.length === 0) return null;
  return (
    <ul
      className="grid gap-1 rounded-xl border p-3 text-sm"
      aria-label="Avisos de la lectura"
      data-testid="notices"
    >
      {notices.map((notice, index) => (
        <li key={`${notice.sheet}-${index}`}>{notice.message}</li>
      ))}
    </ul>
  );
}
