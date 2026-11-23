import type { ComponentProps } from 'react';
import { Button } from '@/components/ui/button';

/** Submit button that disables itself while the request is in flight. */
export function SubmitButton({
  pending,
  pendingLabel = 'Enviando…',
  children,
  ...props
}: ComponentProps<typeof Button> & {
  pending?: boolean;
  pendingLabel?: string;
}) {
  return (
    <Button
      type="submit"
      disabled={pending || props.disabled}
      aria-disabled={pending || props.disabled}
      {...props}
    >
      {pending ? pendingLabel : children}
    </Button>
  );
}
