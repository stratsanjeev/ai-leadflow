// Cloudflare Pages advanced-mode Worker. No secrets are built into the SPA.
const encode = (value) => new TextEncoder().encode(value);
const digest = async (value) => {
  const hash = await crypto.subtle.digest('SHA-256', encode(value));
  return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('');
};

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const origin = env.STAGING_ORIGIN;
    const key = env.STAGING_GATE;
    const pass = env.STAGING_PASSWORD;
    if (
      !key ||
      key.length < 40 ||
      !pass ||
      pass.length < 32 ||
      url.origin !== origin ||
      !/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/.test(env.STAGING_API)
    )
      return new Response(null, { status: 403 });
    const auth = req.headers.get('Authorization') || '';
    const cookie = req.headers
      .get('Cookie')
      ?.match(/(?:^|; )__Host-stage=([a-f0-9]{64})(?:;|$)/)?.[1];
    const ticket = await digest('staging:' + origin + ':' + pass + ':' + key);
    const api = url.pathname.startsWith('/api/');
    if (api) {
      if (
        cookie !== ticket ||
        (req.headers.has('Origin') && req.headers.get('Origin') !== origin) ||
        (req.headers.get('Sec-Fetch-Site') || 'same-origin') !== 'same-origin'
      )
        return new Response(null, { status: 403 });
      const headers = new Headers({ 'X-Staging-Gate': key, Origin: origin });
      if (auth.startsWith('Bearer ')) headers.set('Authorization', auth);
      if (req.headers.has('X-Organization-Id'))
        headers.set('X-Organization-Id', req.headers.get('X-Organization-Id'));
      if (req.headers.has('Content-Type'))
        headers.set('Content-Type', req.headers.get('Content-Type'));
      const res = await env.API.fetch(env.STAGING_API + url.pathname + url.search, {
        method: req.method,
        headers,
        body: ['GET', 'HEAD'].includes(req.method) ? undefined : req.body,
        redirect: 'manual',
      });
      if (res.status >= 300 && res.status < 400) return new Response(null, { status: 502 });
      const response = new Response(res.body, res);
      response.headers.set('Cache-Control', 'private, no-store');
      response.headers.delete('Set-Cookie');
      return response;
    }
    if (cookie !== ticket && auth !== 'Basic ' + btoa('staging:' + pass))
      return new Response(null, {
        status: 401,
        headers: {
          'WWW-Authenticate': 'Basic realm="Restricted staging"',
          'Cache-Control': 'no-store',
        },
      });
    const asset = await env.ASSETS.fetch(
      new Request(url, { method: req.method === 'HEAD' ? 'HEAD' : 'GET' }),
    );
    const res = new Response(asset.body, asset);
    res.headers.set('Cache-Control', 'private, no-store');
    res.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
    if (cookie !== ticket)
      res.headers.set(
        'Set-Cookie',
        '__Host-stage=' + ticket + '; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=3600',
      );
    return res;
  },
};
