// Small typed fetch wrapper. The browser always talks to the same origin
// (`/api/*`), which the Next.js proxy forwards to the NestJS API, so the
// HttpOnly session cookie is first-party and the API Origin check passes.

export const API_BASE = '/api';

/** Fired on `window` when an API call answers 401 for a session we thought valid. */
export const SESSION_EXPIRED_EVENT = 'dentsupply:session-expired';

export type FieldErrors = Record<string, string[]>;

/** Stable code used when the API did not send one. */
export const NETWORK_ERROR = 'NETWORK_ERROR';
export const UNKNOWN_ERROR = 'UNKNOWN_ERROR';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: FieldErrors;
  readonly extra: Record<string, unknown>;

  constructor(input: {
    status: number;
    code: string;
    message: string;
    fields?: FieldErrors;
    extra?: Record<string, unknown>;
  }) {
    super(input.message);
    this.name = 'ApiError';
    this.status = input.status;
    this.code = input.code;
    this.fields = input.fields ?? {};
    this.extra = input.extra ?? {};
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

function defaultCode(status: number): string {
  if (status === 401) return 'UNAUTHENTICATED';
  if (status === 404) return 'NOT_FOUND';
  if (status === 403) return 'FORBIDDEN';
  return UNKNOWN_ERROR;
}

function parseFields(value: unknown): FieldErrors {
  if (typeof value !== 'object' || value === null) return {};
  const fields: FieldErrors = {};
  for (const [name, issues] of Object.entries(value)) {
    if (!Array.isArray(issues)) continue;
    const messages = issues
      .map((issue) =>
        typeof issue === 'object' && issue !== null && 'message' in issue
          ? String((issue as { message: unknown }).message)
          : null,
      )
      .filter((message): message is string => message !== null);
    if (messages.length > 0) fields[name] = messages;
  }
  return fields;
}

async function toApiError(response: Response): Promise<ApiError> {
  let payload: unknown = null;
  try {
    payload = await response.json();
  } catch {
    // Empty or non-JSON error body: fall back to the status.
  }
  const body =
    typeof payload === 'object' && payload !== null
      ? (payload as Record<string, unknown>)
      : {};
  const { statusCode, code, message, fields, ...extra } = body;
  void statusCode;
  return new ApiError({
    status: response.status,
    code: typeof code === 'string' ? code : defaultCode(response.status),
    message: typeof message === 'string' ? message : response.statusText,
    fields: parseFields(fields),
    extra,
  });
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  signal?: AbortSignal;
}

/**
 * Calls the API and returns the parsed JSON body (`undefined` for empty
 * responses). Any non-2xx answer or network failure throws an `ApiError`.
 */
export async function apiRequest<T>(
  path: string,
  { method = 'GET', body, signal }: RequestOptions = {},
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      credentials: 'same-origin',
      signal,
      // A FormData body (a file upload) sets its own multipart content type.
      headers:
        body === undefined || body instanceof FormData
          ? undefined
          : { 'content-type': 'application/json' },
      body:
        body === undefined || body instanceof FormData
          ? body
          : JSON.stringify(body),
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw error;
    }
    throw new ApiError({
      status: 0,
      code: NETWORK_ERROR,
      message: 'Network error',
    });
  }
  if (!response.ok) {
    if (response.status === 401 && path !== '/auth/login' && path !== '/me') {
      window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    }
    throw await toApiError(response);
  }
  if (response.status === 204) return undefined as T;
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}
