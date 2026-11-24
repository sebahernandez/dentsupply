import 'server-only';

// Same-origin proxy to the NestJS API. The browser only ever talks to the web
// origin, so the session cookie (HttpOnly, SameSite=Lax) is first-party and the
// API's Origin check sees the trusted WEB_ORIGIN. Nothing is rewritten except
// the path: cookies, Origin and bodies travel untouched in both directions.
// The one header that is rewritten is X-Forwarded-For (the real client IP, set
// by this server and never taken from the browser).

import { buildUpstreamHeaders } from './upstream-headers';

const DEFAULT_API_URL = 'http://localhost:3001';

const SKIPPED_RESPONSE_HEADERS = new Set([
  'connection',
  'keep-alive',
  'transfer-encoding',
  'content-encoding',
  'content-length',
  // Appended one by one below: `Headers` would otherwise fold them into one.
  'set-cookie',
]);

function apiBaseUrl(): URL {
  return new URL(process.env.API_URL?.trim() || DEFAULT_API_URL);
}

export async function proxyToApi(
  request: Request,
  upstreamSegments: string[],
): Promise<Response> {
  const target = apiBaseUrl();
  // Rebuilt from encoded segments so a crafted path can never change the host.
  target.pathname =
    '/' +
    upstreamSegments.map((segment) => encodeURIComponent(segment)).join('/');
  target.search = new URL(request.url).search;

  // Cookies, Origin and the rest travel untouched; the client address is
  // rebuilt (see upstream-headers.ts), never forwarded from the browser.
  const headers = buildUpstreamHeaders(request.headers);

  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: request.method,
      headers,
      body: hasBody ? await request.arrayBuffer() : undefined,
      // OAuth callbacks answer with redirects the browser must follow itself.
      redirect: 'manual',
      cache: 'no-store',
    });
  } catch {
    return Response.json(
      {
        statusCode: 502,
        code: 'UPSTREAM_UNAVAILABLE',
        message: 'API unavailable',
      },
      { status: 502 },
    );
  }

  const responseHeaders = new Headers();
  upstream.headers.forEach((value, key) => {
    if (!SKIPPED_RESPONSE_HEADERS.has(key.toLowerCase())) {
      responseHeaders.set(key, value);
    }
  });
  for (const cookie of upstream.headers.getSetCookie()) {
    responseHeaders.append('set-cookie', cookie);
  }
  const noBody = upstream.status === 204 || upstream.status === 304;
  return new Response(noBody ? null : upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}
