import { afterEach, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { OpenAICompatProvider } from '../src/services/ai/openaiCompatProvider.js';
import { nativeRead } from '../src/nativeRead.js';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
it('native reads fail closed, isolate origins and leave writes to Express', async () => {
  vi.stubEnv('SUPABASE_URL', 'https://test.supabase.co');
  vi.stubEnv('SUPABASE_JWT_SECRET','test-jwt-secret-for-analytics-only!');
  vi.stubEnv('SUPABASE_JWT_ALG','HS256');
  for (const path of ['/api/auth/me', '/api/orgs']) {
    const url = 'https://app.invalid' + path;
    const res = await nativeRead(
      new Request(url, {
        headers: { Origin: 'https://wrong.invalid', Authorization: 'Bearer invalid' },
      }),
      ['https://app.invalid'],
    );
    expect(res?.status).toBe(401);
    expect(res?.headers.get('cache-control')).toBe('no-store');
    expect(res?.headers.has('access-control-allow-origin')).toBe(false);
    expect(nativeRead(new Request(url, { method: 'POST' }), [])).toBeUndefined();
  }
});
const generate = (maxRetries = 0) =>
  new OpenAICompatProvider({
    model: 'fixture',
    apiKey: 'test',
    baseUrl: 'https://fixture.invalid',
    timeoutMs: 50,
    maxRetries,
  }).generateStructured({
    systemPrompt: 'test',
    userPrompt: 'test',
    outputSchema: z.object({ score: z.number() }),
  });
it('bounds retries after throttling', async () => {
  const mock = vi
    .fn()
    .mockResolvedValueOnce(new Response(null, { status: 429 }))
    .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '{"score":4}' } }] }));
  vi.stubGlobal('fetch', mock);
  await expect(generate(1)).resolves.toEqual({ score: 4 });
  expect(mock).toHaveBeenCalledTimes(2);
});
it.each([
  new Response('invalid'),
  new Response('x'.repeat(131073)),
  Response.json({ choices: [{ message: { content: '{}' } }] }),
  new Response(null, { status: 503 }),
])('rejects unsafe upstream output', async (response) => {
  const mock = vi.fn().mockResolvedValue(response);
  vi.stubGlobal('fetch', mock);
  await expect(generate()).rejects.toThrow();
  expect(mock).toHaveBeenCalledTimes(1);
});
it('aborts a stalled provider', async () => {
  vi.stubGlobal(
    'fetch',
    (_: unknown, { signal }: RequestInit) =>
      new Promise((_, reject) => signal!.addEventListener('abort', () => reject(signal!.reason))),
  );
  await expect(generate()).rejects.toThrow();
});
