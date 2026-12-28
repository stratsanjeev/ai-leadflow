import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

it('initializes the server client without I/O and never reuses a browser session', async () => {
  const key = crypto.randomUUID();
  vi.stubEnv('SUPABASE_URL', 'https://db.invalid');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY', key);
  const transport = vi.fn(async (_url: unknown, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    expect(headers.get('apikey')).toBe(key);
    expect(headers.get('authorization')).toBe('Bearer ' + key);
    return Response.json([]);
  });
  vi.stubGlobal('fetch', transport);
  const { getSupabaseAdmin } = await import('../src/db/supabase.js');
  const client = getSupabaseAdmin();
  expect(client).toBe(getSupabaseAdmin());
  expect(transport).not.toHaveBeenCalled();
  expect(() => client.auth.getSession).toThrow();
  const { error } = await client.from('organizations').select('id');
  expect(error).toBeNull();
  expect(transport).toHaveBeenCalledTimes(1);
});
