import type { ReactNode } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';

export function PageLoading({ label = 'Cargando…' }: { label?: string }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="py-10 text-center text-sm text-muted-foreground"
    >
      {label}
    </div>
  );
}

export function PageError({
  message,
  onRetry,
  children,
}: {
  message: string;
  onRetry?: () => void;
  children?: ReactNode;
}) {
  return (
    <Alert variant="destructive">
      <AlertDescription className="grid gap-2">
        <span>{message}</span>
        {onRetry ? (
          <Button
            variant="outline"
            size="sm"
            className="w-fit"
            onClick={onRetry}
          >
            Reintentar
          </Button>
        ) : null}
        {children}
      </AlertDescription>
    </Alert>
  );
}
