import { describe, it, expect, vi } from 'vitest';
import { providers, workerProviders } from '../src/services/delivery.js';
import { processNext } from '../src/services/queueWorker.js';
import type { getSupabaseAdmin } from '../src/db/supabase.js';

const org = '11111111-1111-4111-8111-111111111111';
const input = {
  organizationId: org,
  validForMs: 5000,
  key: 'delivery:' + org,
  channel: 'email' as const,
  recipient: 'test@example.org',
  subject: 'Review',
  body: 'Text',
};
const env = {
  DELIVERY_ORG_ID: org,
  RESEND_FROM: 'from@example.org',
  RESEND_API_KEY: 'test-only-secret',
  WHATSAPP_ACCESS_TOKEN: 'test-only-token',
  WHATSAPP_PHONE_NUMBER_ID: '123',
  WHATSAPP_GRAPH_VERSION: 'v21.0',
};
describe('Provider adapters with mocked HTTP', () => {
  it('requires valid credentials and destination before network access', async () => {
    const transport = vi.fn();
    expect((await providers({}, transport).sendEmail(input)).outcome).toBe('configuration');
    expect(
      (await providers(env, transport).sendEmail({ ...input, recipient: 'bad' })).outcome,
    ).toBe('permanent');
    expect(transport).not.toHaveBeenCalled();
  });
  it('requires provider references and reuses the delivery key', async () => {
    const transport = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ id: 'email-1' }))
      .mockResolvedValueOnce(Response.json({ messages: [{ id: 'wa-1' }] }));
    const api = providers(env, transport);
    expect(await api.sendEmail(input)).toEqual({ outcome: 'accepted', reference: 'email-1' });
    expect(transport.mock.calls[0]?.[1].headers['Idempotency-Key']).toBe(input.key);
    expect(
      await api.sendWhatsApp({
        ...input,
        channel: 'whatsapp',
        recipient: '+12025550123',
        subject: null,
      }),
    ).toEqual({ outcome: 'accepted', reference: 'wa-1' });
  });
  it.each([
    [429, 'transient'],
    [400, 'permanent'],
    [503, 'uncertain'],
    [408, 'uncertain'],
    [200, 'uncertain'],
    [401, 'configuration'],
  ] as const)('normalizes HTTP %i without leaking responses', async (status, outcome) => {
    const result = await providers(env, async () =>
      Response.json({ error: env.RESEND_API_KEY }, { status }),
    ).sendEmail(input);
    expect(result.outcome).toBe(outcome);
    expect(JSON.stringify(result)).not.toContain(env.RESEND_API_KEY);
  });
  it('treats lost acknowledgements as uncertain', async () => {
    const api = providers(env, async () => {
      throw new Error(env.RESEND_API_KEY);
    });
    expect(await api.sendEmail(input)).toEqual({
      outcome: 'uncertain',
      code: 'unknown_provider_outcome',
    });
  });
});
describe('Worker protocol', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  function database(...values: unknown[]) {
    const rpc = vi.fn(() => ({ abortSignal: async () => ({ data: values.shift(), error: null }) }));
    return { rpc, db: { rpc } as unknown as ReturnType<typeof getSupabaseAdmin> };
  }
  it('blocks delayed or misrouted authorizations before network access', async () => {
    for (const value of [
      input,
      { ...input, organizationId: '22222222-2222-4222-8222-222222222222' },
    ]) {
      const { db, rpc } = database({ id, token: id }, value, true);
      const transport = vi.fn();
      const clock = vi
        .spyOn(performance, 'now')
        .mockReturnValueOnce(0)
        .mockReturnValueOnce(value === input ? 5001 : 1);
      try {
        await processNext(db, id, providers(env, transport));
      } finally {
        clock.mockRestore();
      }
      expect(transport).not.toHaveBeenCalled();
      expect(rpc).toHaveBeenLastCalledWith(
        'finish_delivery',
        expect.objectContaining({ p_outcome: 'blocked' }),
      );
    }
  });
  it('does not send when preflight is refused', async () => {
    const { db } = database({ id, token: id }, null);
    const transport = vi.fn();
    await processNext(db, id, providers(env, transport));
    expect(transport).not.toHaveBeenCalled();
  });
  it('reports ambiguous results once and never retries locally', async () => {
    const { db, rpc } = database({ id, token: id }, input, true);
    const transport = vi.fn().mockRejectedValue(new Error('timeout'));
    await processNext(db, id, providers(env, transport));
    expect(transport).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenLastCalledWith(
      'finish_delivery',
      expect.objectContaining({ p_id: id, p_token: id, p_outcome: 'uncertain' }),
    );
  });
});

it('requires an explicitly bound worker and complete channel credentials', () => {
  expect(() => workerProviders({ DELIVERY_ORG_ID: org })).toThrow();
  expect(() => workerProviders({ ...env, DELIVERY_ORG_ID: '' })).toThrow();
  expect(() => workerProviders({ ...env, RESEND_FROM: '' })).toThrow();
  expect(workerProviders(env).channels).toEqual(['email', 'whatsapp']);
});
it('distinguishes quotas, provider limits and ambiguous server errors', async () => {
  const transport = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ name: 'daily_quota_exceeded' }, { status: 429 }))
    .mockResolvedValueOnce(
      Response.json(
        { error: { code: 131056 } },
        { status: 400, headers: { 'Retry-After': '120' } },
      ),
    )
    .mockResolvedValueOnce(Response.json({ name: 'rate_limit_exceeded' }, { status: 503 }));
  const api = providers(env, transport);
  expect((await api.sendEmail(input)).outcome).toBe('configuration');
  expect(
    await api.sendWhatsApp({ ...input, channel: 'whatsapp', recipient: '+12025550123' }),
  ).toMatchObject({ outcome: 'transient', retryAfter: 120 });
  expect((await api.sendEmail(input)).outcome).toBe('uncertain');
});
