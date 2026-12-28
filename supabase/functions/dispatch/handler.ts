import { createClient } from '@supabase/supabase-js';
import { workerProviders } from '../../../apps/api/src/services/delivery.js';
import { processNext } from '../../../apps/api/src/services/queueWorker.js';
import type { Database } from '../../../apps/api/src/types/database.js';

const encode = (s: string) => new TextEncoder().encode(s);
export async function dispatch(
  req: Request,
  env: Record<string, string>,
  transport: typeof fetch = fetch,
  clock = () => performance.now(),
) {
  const start = clock(),
    id = crypto.randomUUID();
  const reply = (status: number, count = 0) =>
    Response.json({ id, count }, { status, headers: { 'Cache-Control': 'no-store' } });
  const key = env.SCHEDULER_SECRET,
    tick = req.headers.get('x-dispatch-time') || '',
    mac = req.headers.get('x-dispatch-signature') || '';
  if (
    req.method !== 'POST' ||
    !key ||
    key.length < 32 ||
    !/^\d{10}$/.test(tick) ||
    !/^([a-f0-9]{2}){32}$/.test(mac) ||
    Math.abs(Date.now() / 1000 - Number(tick)) > 60
  )
    return reply(403);
  const signer = await crypto.subtle.importKey(
    'raw',
    encode(key),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );
  if (
    !(await crypto.subtle.verify(
      'HMAC',
      signer,
      Uint8Array.from(mac.match(/../g)!, (x) => parseInt(x, 16)),
      encode('leadflow-dispatch:' + tick),
    ))
  )
    return reply(403);
  if (env.DISPATCH_ENABLED !== 'true' || env.DELIVERY_ENABLED !== 'true') return reply(503);
  let count = 0;
  try {
    const batch = Number(env.DISPATCH_BATCH ?? 1);
    if (!Number.isInteger(batch) || batch < 1 || batch > 5) throw Error();
    const deadline = AbortSignal.timeout(75000);
    const bounded: typeof fetch = async (input, init) => {
      const signal = init?.signal ? AbortSignal.any([init.signal, deadline]) : deadline;
      return transport(input, { ...init, signal, redirect: 'error' });
    };
    const db = createClient<Database>(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: bounded },
    });
    const adapters = workerProviders(env, bounded);
    const gate = await db
      .rpc('admit_dispatch', { p_tick: Number(tick) })
      .abortSignal(AbortSignal.timeout(5000));
    if (gate.error) throw Error();
    if (gate.data !== true) return reply(409);
    // Leave 60s for all four 15s waits and 5s for scheduling/serialization.
    while (count < batch && !deadline.aborted && clock() - start < 10000) {
      if (!(await processNext(db, id, adapters))) break;
      count++;
    }
    console.log(
      JSON.stringify({
        event: 'dispatch_complete',
        id,
        count,
        elapsed: Math.round(clock() - start),
      }),
    );
    return reply(200, count);
  } catch {
    console.error(JSON.stringify({ event: 'dispatch_interrupted', id, count }));
    return reply(503, count);
  }
}
