import { z } from 'zod';
import type { getSupabaseAdmin } from '../db/supabase.js';
import { payloadSchema, type TenantProviders } from './delivery.js';
type Client = ReturnType<typeof getSupabaseAdmin>;
const claim = z.object({ id: z.string().uuid(), token: z.string().uuid() });
const deadline = () => AbortSignal.timeout(15000);

export class QueueError extends Error {
  constructor(
    operation: string,
    readonly id?: string,
  ) {
    super(operation);
  }
}

export async function processNext(db: Client, worker: string, adapters: TenantProviders) {
  const job = await db
    .rpc('claim_delivery', {
      p_worker: worker,
      p_org: adapters.organizationId,
      p_channels: adapters.channels,
    })
    .abortSignal(deadline());
  if (job.error) throw new QueueError('claim');
  if (!job.data) return false;
  const { id, token } = claim.parse(job.data);
  const args = { p_id: id, p_token: token };
  const start = performance.now(),
    wall = Date.now();
  const ready = await db.rpc('begin_delivery', args).abortSignal(deadline());
  if (ready.error) throw new QueueError('authorize', id);
  if (!ready.data) return true;
  const parsed = payloadSchema.safeParse(ready.data);
  const message = parsed.data;
  // Charge the entire RPC round trip against the short authorization window.
  // There is no asynchronous step between this check and fetch.
  const elapsed = Math.max(performance.now() - start, Date.now() - wall);
  const result =
    !message ||
    message.organizationId !== adapters.organizationId ||
    !adapters.channels.includes(message.channel) ||
    message.key !== 'delivery:' + id ||
    elapsed >= message.validForMs
      ? ({ outcome: 'blocked', code: 'invalid_or_expired_authorization' } as const)
      : await (message.channel === 'email'
          ? adapters.sendEmail(message)
          : adapters.sendWhatsApp(message));
  const finished = await db
    .rpc('finish_delivery', {
      ...args,
      p_outcome: result.outcome,
      p_reference: 'reference' in result ? result.reference : null,
      p_code: 'code' in result ? result.code : null,
      p_wait: 'retryAfter' in result ? (result.retryAfter ?? null) : null,
    })
    .abortSignal(deadline());
  if (finished.error || !finished.data) throw new QueueError('commit_result', id);
  return true;
}
