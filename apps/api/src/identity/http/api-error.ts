import { HttpException, type HttpStatus } from '@nestjs/common';

/** Error with a stable machine-readable `code` next to the human message. */
export function apiError(
  status: HttpStatus,
  code: string,
  message: string,
  extra: Record<string, unknown> = {},
): HttpException {
  return new HttpException(
    { statusCode: status, code, message, ...extra },
    status,
  );
}
