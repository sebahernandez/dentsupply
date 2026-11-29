import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import type { ActionError } from './errors';

/**
 * A failure in plain language with its reference code and no technical
 * detail (HU-023). `role="alert"` announces it when it appears.
 */
export function ErrorAlert({
  title,
  error,
  children,
}: {
  title?: string;
  error: ActionError;
  children?: React.ReactNode;
}) {
  return (
    <Alert variant="destructive" data-testid="list-error">
      {title ? <AlertTitle>{title}</AlertTitle> : null}
      <AlertDescription className="grid gap-2">
        <span>{error.message}</span>
        {error.reference ? (
          <span className="text-xs">
            Código de referencia:{' '}
            <code data-testid="error-reference">{error.reference}</code>
          </span>
        ) : null}
        {children}
      </AlertDescription>
    </Alert>
  );
}
