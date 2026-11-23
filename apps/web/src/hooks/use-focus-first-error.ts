'use client';

import { useEffect, type RefObject } from 'react';

/**
 * Moves focus to the first invalid field (or to the form-level alert) whenever
 * a new set of errors arrives, so keyboard and screen-reader users land on the
 * problem. `errors` must change identity on every failed submission.
 */
export function useFocusFirstError(
  formRef: RefObject<HTMLElement | null>,
  errors: unknown,
): void {
  useEffect(() => {
    if (!errors) return;
    const form = formRef.current;
    if (!form) return;
    const target =
      form.querySelector<HTMLElement>('[aria-invalid="true"]') ??
      form.querySelector<HTMLElement>('[data-form-error]');
    target?.focus();
  }, [errors, formRef]);
}
