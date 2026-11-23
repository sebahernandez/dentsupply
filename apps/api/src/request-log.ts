/**
 * Request serializer for pino-http: logs the path only. Query strings can
 * carry secrets (the OIDC callback has `code` and `state`), so they and the
 * parsed `query` object are never written to the logs.
 */
export function serializeRequest<T extends { url?: string; query?: unknown }>(
  req: T,
): Omit<T, 'query'> {
  const { query: _query, ...rest } = req;
  return {
    ...rest,
    url: typeof req.url === 'string' ? req.url.split('?')[0] : req.url,
  } as Omit<T, 'query'>;
}
