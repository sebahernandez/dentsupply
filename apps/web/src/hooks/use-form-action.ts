'use client';

import { useCallback, useState } from 'react';
import { describeError } from '@/lib/errors/messages';

/**
 * State of one submit-style action: pending flag, a form-level error and the
 * API's per-field errors, all in Spanish. `run` resolves to true on success.
 */
export function useFormAction<V>(action: (values: V) => Promise<unknown>) {
  const [pending, setPending] = useState(false);
  const [formError, setFormError] = useState<string>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const run = useCallback(
    async (values: V): Promise<boolean> => {
      setPending(true);
      setFormError(undefined);
      setFieldErrors({});
      try {
        await action(values);
        return true;
      } catch (error) {
        const failure = describeError(error);
        setFieldErrors(failure.fields);
        setFormError(failure.formError);
        return false;
      } finally {
        setPending(false);
      }
    },
    [action],
  );

  const reset = useCallback(() => {
    setFormError(undefined);
    setFieldErrors({});
  }, []);

  return { pending, formError, fieldErrors, run, reset };
}
