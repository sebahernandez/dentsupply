import { Button } from '@/components/ui/button';

/**
 * "Continuar con tu búsqueda «…»" (HU-002). It is only an offer: nothing runs
 * until the user accepts, and dismissing deletes the query for good.
 */
export function PendingSearchView({
  queryText,
  busy,
  error,
  onAccept,
  onDismiss,
}: {
  queryText: string;
  busy: boolean;
  error?: string;
  onAccept: () => void;
  onDismiss: () => void;
}) {
  return (
    <section
      aria-label="Búsqueda pendiente"
      className="mb-6 grid gap-3 rounded-xl border bg-muted/40 p-4"
      data-testid="pending-search"
    >
      <p className="font-medium">
        Continuar con tu búsqueda «
        <span data-testid="pending-query">{queryText}</span>»
      </p>
      <p className="text-sm text-muted-foreground">
        La guardamos cuando se acabaron tus búsquedas gratuitas. No se ejecuta
        hasta que lo confirmes.
      </p>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={onAccept} disabled={busy}>
          {busy ? 'Buscando…' : 'Continuar con la búsqueda'}
        </Button>
        <Button size="sm" variant="outline" onClick={onDismiss} disabled={busy}>
          Descartar
        </Button>
      </div>
    </section>
  );
}
