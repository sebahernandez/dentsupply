import 'server-only';

// Same-origin proxy to the NestJS API. The browser only ever talks to the web
// origin, so the session cookie (HttpOnly, SameSite=Lax) is first-party and the
// API's Origin check sees the trusted WEB_ORIGIN. Nothing is rewritten except
// the path: cookies, Origin and bodies travel untouched in both directions.

const DEFAULT_API_URL = 'http://localhost:3001';

/** Headers that describe the hop to the proxy, not the message itself. */
const SKIPPED_REQUEST_HEADERS = new Set([
  'host',
  'connection',
  'keep-alive',
  'transfer-encoding',
  'upgrade',
  'content-length',
  // The upstream answer is passed through decoded (see below).
  'accept-encoding',
]);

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

  const headers = new Headers();
  request.headers.forEach((value, key) => {
    if (!SKIPPED_REQUEST_HEADERS.has(key.toLowerCase()))
      headers.set(key, value);
  });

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
