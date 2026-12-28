import { ListOrganizationsQuerySchema } from '@ai-leadflow/shared';
import { authenticate } from './middleware/auth.js';
import { AppError, appErrorBody } from './middleware/errors.js';
import { parseInput } from './middleware/validate.js';
import { listOrganizations } from './services/orgs.js';

// Preserve the Express parser for requests with bodies, repeated or nested parameters.
export function nativeRead(request: Request, origins: string[]): Promise<Response> | undefined {
  if (
    request.method !== 'GET' ||
    request.body ||
    request.headers.has('content-length') ||
    request.headers.has('transfer-encoding')
  )
    return;
  const url = new URL(request.url);
  if (url.pathname !== '/api/auth/me' && url.pathname !== '/api/orgs') return;
  const query: Record<string, string> = Object.create(null);
  for (const [key, value] of url.searchParams) {
    if (key in query || key.includes('[')) return;
    query[key] = value;
  }
  return serve(request, url.pathname, origins, query);
}

async function serve(req: Request, path: string, origins: string[], query: Record<string, string>) {
  const headers = new Headers({ 'Cache-Control': 'no-store', Vary: 'Origin' });
  const origin = req.headers.get('origin');
  if (origin && origins.includes(origin)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Credentials', 'true');
  }
  try {
    const user = await authenticate(req.headers.get('authorization') ?? undefined);
    if (path === '/api/auth/me') return Response.json({ user }, { headers });
    const options = parseInput(ListOrganizationsQuerySchema, query, 'query');
    return Response.json(await listOrganizations(user.id, options), { headers });
  } catch (error) {
    const err = error instanceof AppError ? error : AppError.internal('Internal server error');
    if (err.statusCode >= 500)
      console.error(JSON.stringify({ event: 'api_error', status: err.statusCode }));
    return Response.json(appErrorBody(err), { status: err.statusCode, headers });
  }
}
