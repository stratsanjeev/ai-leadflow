// Deno-only laboratory entry. No real transport or user-supplied job data.
import { createClient } from '@supabase/supabase-js';
import { providers } from '../../apps/api/src/services/delivery.js';
import { processNext } from '../../apps/api/src/services/queueWorker.js';
import type { Database } from '../../apps/api/src/types/database.js';

const base = 'http://127.0.0.1:55772';
const org = Deno.env.get('POC_ORG')!;
const token = Deno.env.get('POC_TOKEN')!;
const wake = Deno.env.get('POC_WAKE')!;
if (!org || !token || !wake || wake.length < 32) throw Error('Isolated fixture required');
let simulatedCalls = 0;
Deno.serve({ hostname: '127.0.0.1', port: 55773 }, async (request) => {
  if (request.method !== 'POST' || request.headers.get('authorization') !== 'Bearer ' + wake)
    return new Response(null, { status: 403 });
  const mode = new URL(request.url).pathname;
  if (!['/tick', '/lost-result', '/timeout', '/retryable'].includes(mode))
    return new Response(null, { status: 404 });
  const budget = AbortSignal.timeout(75000);
  let authorized = false;
  const db = createClient<Database>(base, token, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input));
        if (
          url.origin !== base ||
          !/^\/rest\/v1\/rpc\/(claim_delivery|begin_delivery|finish_delivery)$/.test(url.pathname)
        )
          throw Error('Unexpected endpoint');
        const op = url.pathname.split('/').pop();
        if (op === 'begin_delivery') authorized = true;
        if (op === 'finish_delivery' && mode === '/lost-result')
          throw Error('Simulated interruption after send');
        // Local PostgREST has no Supabase gateway prefix.
        const signal = init?.signal ? AbortSignal.any([budget, init.signal]) : budget;
        return fetch(base + url.pathname.slice('/rest/v1'.length), {
          ...init,
          signal,
          redirect: 'error',
        });
      },
    },
  });
  const adapter = providers(
    { DELIVERY_ORG_ID: org, RESEND_FROM: 'fixture@example.org', RESEND_API_KEY: 'simulation-only' },
    async (_url, options) => {
      if (
        !authorized ||
        budget.aborted ||
        !new Headers(options?.headers).get('Idempotency-Key')?.startsWith('delivery:')
      )
        throw Error('Unexpected transport call');
      simulatedCalls++;
      if (mode === '/timeout') {
        // Wait for the actual delivery adapter's 15-second abort signal.
        await new Promise((_, reject) =>
          options?.signal?.addEventListener('abort', () => reject(options.signal?.reason), {
            once: true,
          }),
        );
      }
      if (mode === '/retryable')
        return Response.json({ name: 'rate_limit_exceeded' }, { status: 429 });
      return Response.json({ id: 'simulated-' + simulatedCalls });
    },
  );
  try {
    const processed = await processNext(db, crypto.randomUUID(), adapter);
    return Response.json({ processed, simulatedCalls });
  } catch {
    return Response.json({ simulatedCalls }, { status: 503 });
  }
});
