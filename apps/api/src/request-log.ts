/** Headers that carry the client address; never logged (IPs are not stored raw). */
const ADDRESS_HEADERS = new Set(['x-forwarded-for', 'x-real-ip', 'forwarded']);

/**
 * Request serializer for pino-http: logs the path only. Query strings can
 * carry secrets (the OIDC callback has `code` and `state`), so they and the
 * parsed `query` object are never written to the logs. Request bodies are never
 * serialized at all (searches travel in a POST body for that reason), and
 * neither the peer address nor the forwarded-address headers are logged:
 * client IPs are only ever stored as an HMAC (HU-001).
 */
export function serializeRequest<
  T extends {
    url?: string;
    query?: unknown;
    headers?: Record<string, unknown>;
    remoteAddress?: unknown;
    remotePort?: unknown;
  },
>(req: T): Omit<T, 'query' | 'remoteAddress' | 'remotePort'> {
  const {
    query: _query,
    remoteAddress: _address,
    remotePort: _port,
    ...rest
  } = req;
  const headers = req.headers
    ? Object.fromEntries(
        Object.entries(req.headers).filter(
          ([name]) => !ADDRESS_HEADERS.has(name.toLowerCase()),
        ),
      )
    : undefined;
  return {
    ...rest,
    ...(headers ? { headers } : {}),
    url: typeof req.url === 'string' ? req.url.split('?')[0] : req.url,
  } as Omit<T, 'query' | 'remoteAddress' | 'remotePort'>;
}
