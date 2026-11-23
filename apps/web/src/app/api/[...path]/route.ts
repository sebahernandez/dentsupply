import { proxyToApi } from '@/lib/proxy';

// `/api/<path>` is forwarded to `<API_URL>/<path>`.
async function handle(
  request: Request,
  { params }: RouteContext<'/api/[...path]'>,
) {
  const { path } = await params;
  return proxyToApi(request, path);
}

export {
  handle as GET,
  handle as POST,
  handle as PUT,
  handle as PATCH,
  handle as DELETE,
};
