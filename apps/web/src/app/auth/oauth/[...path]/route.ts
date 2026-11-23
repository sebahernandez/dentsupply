import { proxyToApi } from '@/lib/proxy';

// Google redirects the browser to `<BETTER_AUTH_URL>/auth/oauth/callback/google`.
// When BETTER_AUTH_URL is the public web origin (production), this forwards the
// callback to the API unchanged, so state cookies and the final session cookie
// stay on the web origin. In local development BETTER_AUTH_URL can simply
// point at the API (http://localhost:3001) and this route is not used.
async function handle(
  request: Request,
  { params }: RouteContext<'/auth/oauth/[...path]'>,
) {
  const { path } = await params;
  return proxyToApi(request, ['auth', 'oauth', ...path]);
}

export { handle as GET, handle as POST };
