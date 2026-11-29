import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import Link from 'next/link';
import { Button, buttonVariants } from '@/components/ui/button';
import type { ListFailure } from '@/lib/api/types';

/**
 * A list whose reading failed (HU-017, HU-023): an understandable reason with
 * a reference code, no technical detail, the file kept, and always a way to
 * go on by hand.
 */
export function FailedPanel({
  failure,
  busy,
  onContinueManually,
  onReprocess,
  uploadAnotherHref,
}: {
  failure: ListFailure | null;
  busy: boolean;
  onContinueManually: () => void;
  onReprocess: () => void;
  uploadAnotherHref: string;
}) {
  return (
    <section
      className="grid gap-3"
      aria-labelledby="failed-heading"
      data-testid="failed"
    >
      <h2 id="failed-heading" className="sr-only">
        La lista no se pudo leer
      </h2>
      <Alert variant="destructive" role="alert">
        <AlertTitle>No pudimos leer tu archivo</AlertTitle>
        <AlertDescription className="grid gap-2">
          <span data-testid="failure-message">
            {failure?.message ??
              'No pudimos leer el archivo. Puedes volver a intentarlo o cargar los ítems a mano.'}
          </span>
          {failure?.reference ? (
            <span className="text-xs">
              Código de referencia:{' '}
              <code data-testid="failure-reference">{failure.reference}</code>
            </span>
          ) : null}
        </AlertDescription>
      </Alert>
      <p className="text-sm text-muted-foreground">
        Tu archivo original sigue guardado y no perdiste nada. Elige cómo
        seguir:
      </p>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={onContinueManually}>
          Cargar los ítems a mano
        </Button>
        <Button variant="outline" disabled={busy} onClick={onReprocess}>
          Volver a intentar la lectura
        </Button>
        <Link
          href={uploadAnotherHref}
          className={buttonVariants({ variant: 'outline' })}
        >
          Subir otro archivo
        </Link>
      </div>
    </section>
  );
}
