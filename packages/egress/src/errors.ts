export type EgressErrorCode =
  | 'INVALID_URL'
  | 'NOT_HTTPS'
  | 'URL_CREDENTIALS'
  | 'PORT_NOT_ALLOWED'
  | 'BLOCKED_ADDRESS'
  | 'DNS_FAILURE'
  | 'TOO_MANY_REDIRECTS'
  | 'REDIRECT_INVALID'
  | 'REDIRECT_BLOCKED'
  | 'TIMEOUT'
  | 'NETWORK'
  | 'RESPONSE_TOO_LARGE';

const TRANSIENT_CODES: ReadonlySet<EgressErrorCode> = new Set([
  'DNS_FAILURE',
  'TIMEOUT',
  'NETWORK',
]);

/** Transport or policy failure of an outbound request. HTTP status codes never raise it. */
export class EgressError extends Error {
  readonly code: EgressErrorCode;
  /** True when retrying later may succeed (DNS, timeout, network). Policy errors are not transient. */
  readonly transient: boolean;

  constructor(
    code: EgressErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = 'EgressError';
    this.code = code;
    this.transient = TRANSIENT_CODES.has(code);
  }
}
