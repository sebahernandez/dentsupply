import { BadRequestException } from '@nestjs/common';

/** Structural subset of the Standard Schema issue shape. */
export interface SchemaIssue {
  readonly message: string;
  readonly path?:
    ReadonlyArray<PropertyKey | { readonly key: PropertyKey }> | undefined;
}

export interface FieldIssue {
  rule: string;
  message: string;
}

/**
 * Builds the field-level validation error: one entry per offending field,
 * each with the rule that was broken and a user-facing message.
 */
export function validationException(
  issues: readonly SchemaIssue[],
): BadRequestException {
  const fields: Record<string, FieldIssue[]> = {};
  for (const issue of issues) {
    const path = (issue.path ?? [])
      .map((segment) =>
        String(typeof segment === 'object' ? segment.key : segment),
      )
      .join('.');
    const field = path || '_';
    const rule = (issue as { code?: string }).code ?? 'invalid';
    (fields[field] ??= []).push({ rule, message: issue.message });
  }
  return new BadRequestException({
    statusCode: 400,
    code: 'VALIDATION_FAILED',
    message: 'La solicitud contiene datos inválidos',
    fields,
  });
}
