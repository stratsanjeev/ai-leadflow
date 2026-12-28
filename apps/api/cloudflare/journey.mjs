import { createHmac, randomUUID, randomBytes } from 'node:crypto';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
export async function journey({ post, request, query, org, auth, work, service, S }) {
  const slug = 'team-' + randomUUID();
  const { value: team } = await post(
    '/api/orgs',
    { name: 'Journey', slug },
    201,
    auth,
    S.CreateOrganizationResponseSchema,
  );
  for (const o of [org, team.id])
    await request('/api/orgs/' + o + '/members/me', 200, { schema: S.MemberListResponseSchema });
  const id = team.id,
    leads = '/api/leads/' + id,
    auto = '/api/automations/' + id;
  const input = {
    organization_id: id,
    full_name: 'Taylor',
    email: 'taylor@example.org',
    company: 'Journey',
    message: 'Budget ready',
  };
  for (let i = 0; i < 2; i++)
    await request('/api/public/leads', 202, {
      method: 'POST',
      body: input,
      token: null,
      headers: { 'cf-connecting-ip': '192.0.2.30' },
    });
  const list = (await request(leads, 200, { schema: S.LeadListResponseSchema })).value;
  assert.equal(list.data.length, 1);
  const l = list.data[0],
    path = leads + '/' + l.id;
  await request(path, 200, {
    method: 'PATCH',
    body: { company: 'Pilot', expectedUpdatedAt: l.updatedAt },
  });
  await request(path, 409, {
    method: 'PATCH',
    body: { company: 'Stale', expectedUpdatedAt: l.updatedAt },
  });
  await post(path + '/qualify', {});
  const detail = (await request(path, 200, { schema: S.LeadDetailResponseSchema })).value;
  assert.equal(detail.aiScore, 88);
  const generated = (
    await post(
      path + '/messages',
      { messageType: 'Follow-up', channel: 'email' },
      200,
      auth,
      S.GenerateMessageResponseSchema,
    )
  ).value;
  const review = '/api/approvals/' + id + '/' + generated.approval.id;
  const summaries = (
    await request('/api/approvals/' + id, 200, { schema: S.ApprovalListResponseSchema })
  ).value;
  assert.equal(summaries.pagination.pageSize, 20);
  assert.ok(!('body' in summaries.items[0].message));
  await request('/api/approvals/' + id + '?pageSize=21', 400);
  const read = async () =>
    (await request(review, 200, { schema: S.ApprovalDetailResponseSchema })).value.message;
  const original = await read();
  assert.ok(original.body.includes('Taylor'));
  const edit = () =>
    request(review, 200, {
      method: 'PATCH',
      body: { body: 'Reviewed for Taylor', expectedVersion: original.reviewVersion },
    });
  await edit();
  const updated = await read();
  assert.equal(updated.body, 'Reviewed for Taylor');
  await post(review + '/approve', { expectedVersion: original.reviewVersion }, 409);
  await post(review + '/approve', { expectedVersion: updated.reviewVersion });
  const job = (
    await post(
      auto + '/execute',
      {
        approvalId: generated.approval.id,
        idempotencyKey: randomUUID(),
        scheduledAt: new Date(Date.now() + 60000).toISOString(),
        timeZone: 'UTC',
      },
      202,
      auth,
      S.DeliveryCommandSchema,
    )
  ).value;
  console.log(
    'PASS org create/switch, deduped intake, edit, simulated AI, summary, versioned review and schedule',
  );
  const env = {
    SUPABASE_URL: 'http://127.0.0.1:55775',
    SUPABASE_SERVICE_ROLE_KEY: service,
    DELIVERY_ORG_ID: id,
    RESEND_API_KEY: 'test-only-adapter',
    RESEND_FROM: 'sender@example.org',
    DISPATCH_BATCH: '2',
    DISPATCH_ENABLED: 'true',
    DELIVERY_ENABLED: 'true',
    SCHEDULER_SECRET: randomBytes(32).toString('hex'),
  };
  const fixture = join(work, 'dispatch-test.mjs');
  // Prepend a deny-by-default local transport to the actual production build.
  writeFileSync(
    fixture,
    `const serveLocal=Deno.serve;Deno.serve=h=>serveLocal({hostname:"127.0.0.1",port:55776},h);const originalFetch=globalThis.fetch;globalThis.fetch=async(input,init)=>{
 const url=new URL(String(input));
 if(url.origin==='http://127.0.0.1:55775'&&url.pathname.startsWith('/rest/v1/'))return originalFetch(url.origin+url.pathname.slice(8)+url.search,init);
 if(url.href==='https://api.resend.com/emails'&&JSON.parse(init.body).text==='Reviewed for Taylor')return Response.json({id:'simulated-ref'});
 throw Error('transport denied')};
 ` + readFileSync('../../supabase/functions/dispatch/index.js', 'utf8'),
  );
  const child = spawn(
    join(work, 'node_modules/@deno/win32-x64/deno.exe'),
    [
      'run',
      '--no-config',
      '--no-lock',
      '--cached-only',
      '--no-prompt',
      '--allow-env',
      '--allow-net=127.0.0.1:55775,127.0.0.1:55776',
      fixture,
    ],
    {
      cwd: work,
      windowsHide: true,
      stdio: 'ignore',
      env: {
        ...env,
        DENO_DIR: join(work, 'cache'),
        DENO_NO_UPDATE_CHECK: '1',
        SystemRoot: process.env.SystemRoot,
      },
    },
  );
  try {
    let seq = Math.floor(Date.now() / 1000) - 5;
    const tick = async (t, valid = true) => {
      const sig = createHmac('sha256', valid ? env.SCHEDULER_SECRET : 'invalid')
        .update('leadflow-dispatch:' + t)
        .digest('hex');
      return fetch('http://127.0.0.1:55776', {
        method: 'POST',
        headers: { 'x-dispatch-time': String(t), 'x-dispatch-signature': sig },
        signal: AbortSignal.timeout(80000),
      });
    };
    for (let i = 0; i < 60; i++) {
      try {
        assert.equal((await tick(seq, false)).status, 403);
        break;
      } catch (e) {
        if (i === 59) throw e;
        await wait(100);
      }
    }
    assert.equal((await tick(seq - 100)).status, 403);
    const early = await tick(seq);
    assert.equal((await early.json()).count, 0);
    assert.equal((await tick(seq)).status, 409);
    await query('update automation_executions set due_at=now() where id=$1', job.executionId);
    const runs = await Promise.all([tick(++seq), tick(seq)]);
    assert.deepEqual(runs.map((r) => r.status).sort(), [200, 409]);
    assert.equal((await runs.find((r) => r.ok).json()).count, 1);
    const record = (
      await request(auto + '/executions/' + job.executionId, 200, {
        schema: S.ExecutionStatusResponseSchema,
      })
    ).value.execution;
    assert.equal(record.status, 'success');
    assert.equal(record.attemptCount, 1);
    assert.equal(
      (
        await query(
          "select count(*)::int n from lead_activities where lead_id=$1 and activity_type='message_executed'",
          l.id,
        )
      )[0].n,
      1,
    );
    const dashboard = (
      await request('/api/analytics/overview', 200, {
        headers: { 'x-organization-id': id },
        schema: S.AnalyticsOverviewResponseSchema,
      })
    ).value;
    assert.equal(dashboard.kpis.executed_followups, 1);
    console.log(
      'PASS production Deno build, scheduler auth, replay, overlap, simulated provider, history, dashboard',
    );
  } finally {
    child.kill();
  }
}
