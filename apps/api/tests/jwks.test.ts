import { afterEach, expect, it, vi } from 'vitest';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { jwtMode } from '../src/config/env.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it('pins hosted JWKS, checks claims, limits unknown key refreshes and accepts rotation', async () => {
  const origin = 'https://rotation.invalid';
  vi.stubEnv('SUPABASE_URL', origin);
  vi.stubEnv('SUPABASE_JWT_ALG', 'ES256');
  vi.stubEnv('SUPABASE_JWT_SECRET', '');
  const app = createApp();
  const first = await generateKeyPair('ES256');
  const second = await generateKeyPair('ES256');
  const jwk = async (key: typeof first.publicKey, kid: string) => ({...await exportJWK(key), kid, alg:'ES256'});
  let keys = [await jwk(first.publicKey, 'one')];
  const fetchKeys = vi.fn(async (url: string) => {
    expect(String(url)).toBe(origin + '/auth/v1/.well-known/jwks.json');
    return Response.json({keys});
  });
  vi.stubGlobal('fetch', fetchKeys);
  const now = Date.now();
  vi.spyOn(Date, 'now').mockReturnValue(now);
  const token = (claims = {}, kid = 'one', key = first.privateKey) =>
    new SignJWT({sub: crypto.randomUUID(), aud:'authenticated', iss:origin+'/auth/v1',
      role:'authenticated', exp: Math.floor(now/1000)+600, ...claims})
    .setProtectedHeader({alg:'ES256',kid}).sign(key);
  const call = (t:string) => request(app).get('/api/auth/me').set('Authorization','Bearer '+t);
  try {
    expect((await call(await token())).status).toBe(200);
    for (const claims of [{iss:'https://other.invalid/auth/v1'}, {aud:'other'}, {exp:1},
      {exp:undefined}, {role:'service_role'}, {sub:'invalid'}])
      expect((await call(await token(claims))).status).toBe(401);
    expect((await call(await token({}, 'one', second.privateKey))).status).toBe(401);
    expect((await call(await token({}, ''))).status).toBe(401);
    const rotated = await token({}, 'two', second.privateKey);
    expect((await call(rotated)).status).toBe(401);
    const hmac = await new SignJWT({}).setProtectedHeader({alg:'HS256',kid:'one'})
      .sign(new TextEncoder().encode(JSON.stringify(keys[0])));
    expect((await call(hmac)).status).toBe(401);
    expect(fetchKeys).toHaveBeenCalledTimes(1);
    keys = [await jwk(second.publicKey,'two')];
    vi.mocked(Date.now).mockReturnValue(now+31000);
    expect((await call(rotated)).status).toBe(200);
    expect((await call(await token())).status).toBe(401);
    expect(fetchKeys).toHaveBeenCalledTimes(2);
    vi.mocked(Date.now).mockReturnValue(now+340000);
    fetchKeys.mockResolvedValueOnce(new Response(null,{status:503}));
    expect((await call(rotated)).status).toBe(401);
  } finally { vi.restoreAllMocks(); }
});

it('refuses mixed algorithms, production HS256 and non-HTTPS key sources', () => {
  vi.stubEnv('SUPABASE_JWT_ALG','HS256');
  vi.stubEnv('SUPABASE_JWT_SECRET','x'.repeat(40));
  expect(jwtMode('development')).toBe('HS256');
  expect(() => jwtMode('production')).toThrow();
  vi.stubEnv('SUPABASE_JWT_ALG','ES256');
  expect(() => jwtMode('production')).toThrow();
  vi.stubEnv('SUPABASE_JWT_SECRET','');
  vi.stubEnv('SUPABASE_URL','http://unsafe.invalid');
  expect(() => jwtMode('production')).toThrow();
});
