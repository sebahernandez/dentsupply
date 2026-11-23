'use client';

import { Button } from '@/components/ui/button';
import { FormError, StatusMessage } from '@/components/form/fields';

/** Offers a new verification email; reports the outcome without overpromising. */
export function ResendVerification({
  pending,
  status,
  error,
  onResend,
}: {
  pending: boolean;
  status?: string;
  error?: string;
  onResend: () => void;
}) {
  return (
    <div className="grid gap-2">
      <Button
        type="button"
        variant="outline"
        onClick={onResend}
        disabled={pending}
        className="w-fit"
      >
        {pending ? 'Reenviando…' : 'Reenviar correo de verificación'}
      </Button>
      <FormError>{error}</FormError>
      <StatusMessage>{status}</StatusMessage>
    </div>
  );
}
