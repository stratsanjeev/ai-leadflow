import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import gateway from './gateway.mjs';

test('the staging proxy requires a session and forwards only approved headers', async () => {
  const origin = 'https://stage.invalid';
  let upstream;
  const env = {
    STAGING_API: 'https://stage.example.workers.dev',
    STAGING_ORIGIN: origin,
    STAGING_PASSWORD: randomBytes(32).toString('hex'),
    STAGING_GATE: randomBytes(32).toString('hex'),
    ASSETS: { fetch: () => new Response('fixture') },
    API: {
      fetch: (url, init) => {
        upstream = new Request(url, init);
        return new Response('ok', { headers: { 'Set-Cookie': 'unexpected' } });
      },
    },
  };
  const call = (path, headers = {}) => gateway.fetch(new Request(origin + path, { headers }), env);
  assert.equal((await call('/')).status, 401);
  assert.equal((await call('/api/auth/me')).status, 403);
  const authorization = 'Basic ' + btoa('staging:' + env.STAGING_PASSWORD);
  const response = await call('/', { authorization });
  const ticket = response.headers.get('Set-Cookie');
  assert.match(ticket, /Secure; HttpOnly; SameSite=Strict/);
  const cookie = ticket.split(';')[0];
  const path = '/api/analytics/overview';
  assert.equal((await call(path, { cookie, origin: 'https://foreign.invalid' })).status, 403);
  assert.equal((await call(path, { cookie, 'Sec-Fetch-Site': 'cross-site' })).status, 403);
  assert.equal(upstream, undefined);
  const res = await call(path, { cookie, authorization, 'X-Organization-Id': 'fixture' });
  assert.equal(res.status, 200);
  assert.equal(res.headers.has('Set-Cookie'), false);
  assert.equal(upstream.headers.has('Authorization'), false);
  assert.equal(upstream.headers.has('Cookie'), false);
  assert.equal(upstream.headers.get('X-Organization-Id'), 'fixture');
  assert.equal(upstream.headers.get('X-Staging-Gate'), env.STAGING_GATE);
  env.STAGING_PASSWORD = randomBytes(32).toString('hex');
  assert.equal((await call(path, { cookie })).status, 403);
});
