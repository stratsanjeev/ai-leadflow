import backend from '../dist/cloudflare/http.mjs';

export default {
  async fetch(request, env, ctx) {
    const key = env.PROD_GATE;
    if (!key || key.length < 40 || request.headers.get('x-production-gate') !== key)
      return new Response(null, { status: 403 });
    const origin = request.headers.get('origin');
    if (origin && origin !== env.CORS_ORIGIN) return new Response(null, { status: 403 });
    const path = new URL(request.url).pathname;
    if (path !== '/health' && !path.startsWith('/api/')) return new Response(null, { status: 404 });
    const headers = new Headers(request.headers);
    headers.delete('x-production-gate');
    headers.delete('cookie');
    return backend.fetch(new Request(request, { headers }), env, ctx);
  },
};
