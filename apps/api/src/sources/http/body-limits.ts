import type { IncomingMessage } from 'node:http';

/** Express route pattern of the staff's URL list of a public source. */
export const URL_LIST_ROUTE = 'platform/sources/:sourceId/urls';
/** 5,000 URLs are about 400 KB: more than the 100 KB default, less than this. */
export const URL_LIST_BODY_LIMIT = '1mb';

const URL_LIST_PATH = /^\/platform\/sources\/[^/?#]+\/urls\/?(?:[?#].*)?$/;

type Req = Pick<IncomingMessage, 'method' | 'url' | 'headers'> & {
  /** Express keeps the full URL here while `url` is relative to a mount. */
  originalUrl?: string;
};

/** True for the one request that may carry a body above the default limit. */
export function isUrlListRequest(req: Req): boolean {
  return (
    req.method === 'PUT' && URL_LIST_PATH.test(req.originalUrl ?? req.url ?? '')
  );
}

/**
 * `type` of the global JSON parser: it parses `application/json` bodies of
 * every route except the URL list, which has its own (larger) limit.
 */
export function jsonBodyOutsideUrlList(req: Req): boolean {
  if (isUrlListRequest(req)) return false;
  const contentType = req.headers['content-type'];
  return (
    typeof contentType === 'string' && /^application\/json\b/i.test(contentType)
  );
}
