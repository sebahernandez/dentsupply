import { isApiError } from '@/lib/api/client';
import { describeError, errorMessage } from '@/lib/errors/messages';

/** An action failure as the lists screens show it (HU-023). */
export interface ActionError {
  message: string;
  /** Support reference when the API sent one; never a technical detail. */
  reference: string | null;
}

/** The API's request id, the reference code for support. */
export function referenceOf(error: unknown): string | null {
  if (!isApiError(error)) return null;
  const { requestId } = error.extra;
  return typeof requestId === 'string' && requestId ? requestId : null;
}

export function toActionError(error: unknown): ActionError {
  return { message: errorMessage(error), reference: referenceOf(error) };
}

/** Per-field messages plus a form-level one, from a failed request. */
export function toFieldFailure(error: unknown): {
  fields: Record<string, string>;
  form: ActionError | null;
} {
  const { fields, formError } = describeError(error);
  return {
    fields,
    form: formError
      ? { message: formError, reference: referenceOf(error) }
      : null,
  };
}
