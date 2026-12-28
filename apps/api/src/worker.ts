import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';
import { z } from 'zod';
import { getSupabaseAdmin } from './db/supabase.js';
import { workerProviders } from './services/delivery.js';
import { processNext, QueueError } from './services/queueWorker.js';

if (process.env.DELIVERY_ENABLED !== 'true') throw new Error('Live delivery disabled');

const config = z
  .object({
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(2),
    WORKER_POLL_MS: z.coerce.number().int().min(250).max(60000).default(2000),
  })
  .parse(process.env);
const db = getSupabaseAdmin();
const adapters = workerProviders(process.env);
const probe = await db
  .from('organizations')
  .select('id')
  .eq('id', adapters.organizationId)
  .abortSignal(AbortSignal.timeout(10000))
  .maybeSingle();
if (probe.error || !probe.data)
  throw new Error('Worker organization unavailable. Verify server credentials and tenant.');
console.log('Ready delivery channels: %s', adapters.channels.join(', '));
const shutdown = new AbortController();
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => shutdown.abort());
}

async function runSlot() {
  const worker = randomUUID();
  while (!shutdown.signal.aborted) {
    try {
      if (await processNext(db, worker, adapters)) continue;
    } catch (error) {
      console.error('Queue operation failed', {
        worker,
        operation: error instanceof QueueError ? error.message : 'unexpected',
        executionId: error instanceof QueueError ? error.id : undefined,
      });
    }
    await wait(config.WORKER_POLL_MS, undefined, { signal: shutdown.signal }).catch(() => {});
  }
}
console.log('Delivery worker started with %d slots', config.WORKER_CONCURRENCY);
await Promise.all(Array.from({ length: config.WORKER_CONCURRENCY }, runSlot));
console.log('Delivery worker drained');
