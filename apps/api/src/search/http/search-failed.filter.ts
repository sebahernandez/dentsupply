import {
  type ArgumentsHost,
  Catch,
  type ExceptionFilter,
  HttpStatus,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  SEARCH_FAILED_BODY,
  SearchFailedError,
} from '../application/search-errors.js';

/**
 * A search failure is never "no results" (HU-006): it answers 503 with its own
 * code, a retry hint and the request id as the reference for support. No
 * technical detail is included.
 */
@Catch(SearchFailedError)
export class SearchFailedFilter implements ExceptionFilter {
  catch(_exception: SearchFailedError, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const requestId = response.getHeader('x-request-id');
    response.status(HttpStatus.SERVICE_UNAVAILABLE).json({
      statusCode: HttpStatus.SERVICE_UNAVAILABLE,
      ...SEARCH_FAILED_BODY,
      requestId: typeof requestId === 'string' ? requestId : null,
      retryable: true,
    });
  }
}
