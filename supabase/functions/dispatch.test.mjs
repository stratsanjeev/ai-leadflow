import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, randomBytes, createHmac } from 'node:crypto';
import { dispatch } from './dispatch/handler.ts';

async function run(batch, elapsed = 0, age = 0, enabled = 'true', delivery = 'true') {
  const key = randomBytes(32).toString('hex');
  const tick = String(Math.floor(Date.now() / 1000) - age);
  const req = new Request('https://test.invalid', {
    method: 'POST',
    headers: {
      'x-dispatch-time': tick,
      'x-dispatch-signature': createHmac('sha256', key)
        .update('leadflow-dispatch:' + tick)
        .digest('hex'),
    },
  });
  let time = 0,
    calls = 0;
  const response = await dispatch(
    req,
    {
      DISPATCH_ENABLED: enabled,
      DELIVERY_ENABLED: delivery,
      SCHEDULER_SECRET: key,
      DISPATCH_BATCH: String(batch),
      SUPABASE_URL: 'https://fixture.invalid',
      SUPABASE_SERVICE_ROLE_KEY: 'test-only',
      DELIVERY_ORG_ID: randomUUID(),
      RESEND_FROM: 'x@example.org',
      RESEND_API_KEY: 'simulation-only',
    },
    async (url, init) => {
      assert.ok(init.signal);
      assert.equal(init.redirect, 'error');
      calls++;
      switch (new URL(url).pathname.split('/').pop()) {
        case 'admit_dispatch':
          return Response.json(true);
        case 'claim_delivery':
          return Response.json({ id: randomUUID(), token: randomUUID() });
        case 'begin_delivery':
          time = elapsed;
          return Response.json(null);
        default:
          throw Error('Unexpected outbound request');
      }
    },
    () => time,
  );
  return [response.status, (await response.json()).count, calls];
}
test('signed but expired, paused and invalid batches never reach the queue', async () => {
  assert.deepEqual(await run(1, 0, 90), [403, 0, 0]);
  assert.deepEqual(await run(1, 0, 0, 'false'), [503, 0, 0]);
  assert.deepEqual(await run(1, 0, 0, 'true', 'false'), [503, 0, 0]);
  for (const size of [0, 1.5, 6]) assert.deepEqual(await run(size), [503, 0, 0]);
});
test('bounded claims include invalidated deliveries', async () =>
  assert.deepEqual(await run(5), [200, 5, 11]));
test('reserve time for the last claim even with more work', async () =>
  assert.deepEqual(await run(5, 10001), [200, 1, 3]));
