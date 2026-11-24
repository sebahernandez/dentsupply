'use client';

import { useId, type ComponentProps, type ReactNode } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { cn } from '@/lib/utils';

interface FieldFrameProps {
  label: string;
  error?: string;
  hint?: string;
  children: (a11y: {
    id: string;
    'aria-invalid': true | undefined;
    'aria-describedby': string | undefined;
  }) => ReactNode;
}

/** Label + control + hint + error, wired together for assistive technology. */
function FieldFrame({ label, error, hint, children }: FieldFrameProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy =
    [hint ? hintId : null, error ? errorId : null].filter(Boolean).join(' ') ||
    undefined;
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children({
        id,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': describedBy,
      })}
      {hint ? (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

type TextFieldProps = Omit<ComponentProps<typeof Input>, 'id'> & {
  name: string;
  label: string;
  error?: string;
  hint?: string;
};

export function TextField({
  label,
  error,
  hint,
  ...inputProps
}: TextFieldProps) {
  return (
    <FieldFrame label={label} error={error} hint={hint}>
      {(a11y) => <Input {...inputProps} {...a11y} />}
    </FieldFrame>
  );
}

type SelectFieldProps = Omit<ComponentProps<typeof NativeSelect>, 'id'> & {
  name: string;
  label: string;
  error?: string;
  hint?: string;
};

export function SelectField({
  label,
  error,
  hint,
  className,
  children,
  ...selectProps
}: SelectFieldProps) {
  return (
    <FieldFrame label={label} error={error} hint={hint}>
      {(a11y) => (
        <NativeSelect
          className={className ?? 'w-full'}
          {...selectProps}
          {...a11y}
        >
          {children}
        </NativeSelect>
      )}
    </FieldFrame>
  );
}

type TextAreaFieldProps = Omit<ComponentProps<'textarea'>, 'id'> & {
  name: string;
  label: string;
  error?: string;
  hint?: string;
};

export function TextAreaField({
  label,
  error,
  hint,
  className,
  ...textareaProps
}: TextAreaFieldProps) {
  return (
    <FieldFrame label={label} error={error} hint={hint}>
      {(a11y) => (
        <textarea
          {...textareaProps}
          {...a11y}
          className={cn(
            'min-h-20 w-full rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-base transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30',
            className,
          )}
        />
      )}
    </FieldFrame>
  );
}

/** Form-level error. `role="alert"` makes it announce itself when it appears. */
export function FormError({ children }: { children?: ReactNode }) {
  if (!children) return null;
  return (
    <Alert variant="destructive" role="alert" tabIndex={-1} data-form-error>
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  );
}

/** Polite live region for asynchronous outcomes ("saved", "email sent"). */
export function StatusMessage({
  children,
  tone = 'default',
}: {
  children?: ReactNode;
  tone?: 'default' | 'success';
}) {
  return (
    <div role="status" aria-live="polite">
      {children ? (
        <Alert
          role="presentation"
          className={tone === 'success' ? 'border-emerald-600/40' : undefined}
        >
          <AlertDescription>{children}</AlertDescription>
        </Alert>
      ) : null}
    </div>
  );
}
