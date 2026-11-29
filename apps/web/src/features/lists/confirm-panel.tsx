import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import type { ConfirmationBlockedDetail } from '@/lib/api/types';
import { ErrorAlert } from './error-alert';
import type { ActionError } from './errors';
import { PROBLEM_LABELS } from './labels';

/** What stands between the list and its confirmation (HU-021). */
export function BlockedConfirmation({
  message,
  detail,
}: {
  message: string;
  detail: ConfirmationBlockedDetail | null;
}) {
  return (
    <Alert variant="destructive" role="alert" data-testid="confirm-blocked">
      <AlertTitle>No se pudo confirmar la lista</AlertTitle>
      <AlertDescription className="grid gap-2">
        <span>{message}</span>
        {detail && detail.items.length > 0 ? (
          <ul className="list-disc pl-5" aria-label="Ítems pendientes">
            {detail.items.map((item) => (
              <li key={item.id} data-testid="blocked-item">
                <a href={`#item-${item.id}`} className="underline">
                  Ítem {item.position}
                </a>
                : {item.problems.map((p) => PROBLEM_LABELS[p]).join('; ')}
              </li>
            ))}
          </ul>
        ) : null}
        {detail && detail.warnings.length > 0 ? (
          <ul className="list-disc pl-5" aria-label="Avisos pendientes">
            {detail.warnings.map((warning) => (
              <li key={warning.id} data-testid="blocked-warning">
                {warning.page !== null
                  ? `No se pudo leer la página ${warning.page}`
                  : 'No se pudo leer una parte del documento'}
              </li>
            ))}
          </ul>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

/**
 * Explicit confirmation of the whole list (HU-021). Confirming freezes the
 * list as an immutable version and starts the search of its offers; nothing
 * is searched for a draft.
 */
export function ConfirmPanel({
  summaryLabel,
  pending,
  error,
  blocked,
  onConfirm,
}: {
  summaryLabel: string;
  pending: boolean;
  error: ActionError | null;
  blocked: { message: string; detail: ConfirmationBlockedDetail | null } | null;
  onConfirm: () => void;
}) {
  return (
    <section
      className="grid gap-3 rounded-xl border p-4"
      aria-labelledby="confirm-heading"
      data-testid="confirm-panel"
    >
      <h2 id="confirm-heading" className="font-heading text-lg">
        Confirmar la lista
      </h2>
      <p className="text-sm" data-testid="confirm-summary">
        {summaryLabel}
      </p>
      <p className="text-sm text-muted-foreground">
        Al confirmar, la lista completa queda congelada como una versión que ya
        no se puede modificar y buscamos ofertas para cada ítem. Mientras sea un
        borrador no se busca nada.
      </p>
      {blocked ? (
        <BlockedConfirmation
          message={blocked.message}
          detail={blocked.detail}
        />
      ) : null}
      {error ? <ErrorAlert error={error} /> : null}
      <Button className="w-fit" disabled={pending} onClick={onConfirm}>
        {pending ? 'Confirmando…' : 'Confirmar lista completa'}
      </Button>
    </section>
  );
}
