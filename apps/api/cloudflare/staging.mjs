// Staging-only entry. Never use this module for production traffic.
import backend from '../dist/cloudflare/http.mjs';

const nativeFetch = globalThis.fetch;
globalThis.fetch = (input, init) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.href === 'https://fixture.invalid/v1/chat/completions') {
    const result = {
      score: 88,
      customerIntent: 'Purchase',
      summary: 'Simulated qualification',
      recommendedNextAction: 'Review this staging example',
      subject: 'Staging example',
      body: 'Simulated follow-up. No delivery.',
    };
    return Promise.resolve(
      Response.json({ choices: [{ message: { content: JSON.stringify(result) } }] }),
    );
  }
  if (
    url.origin !== process.env.SUPABASE_URL ||
    !(url.pathname.startsWith('/rest/v1/') || url.pathname.startsWith('/auth/v1/'))
  )
    return Promise.reject(new Error('Staging outbound request denied'));
  return nativeFetch(input, { ...init, redirect: 'manual' });
};

export default {
  async fetch(request, env, ctx) {
    const key = env.STAGING_GATE;
    if (!key || key.length < 40 || request.headers.get('x-staging-gate') !== key)
      return new Response(null, { status: 403 });
    const origin = request.headers.get('origin');
    if (origin && origin !== env.CORS_ORIGIN) return new Response(null, { status: 403 });
    const path = new URL(request.url).pathname;
    if (path !== '/health' && !path.startsWith('/api/')) return new Response(null, { status: 404 });
    const headers = new Headers(request.headers);
    headers.delete('x-staging-gate');
    headers.delete('cookie');
    return backend.fetch(new Request(request, { headers }), env, ctx);
  },
};
