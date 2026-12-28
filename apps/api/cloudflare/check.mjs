// Windows-only local proof. No migrations or provider credentials.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID, randomBytes, createHmac, generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import pg from 'pg';
import * as S from '@ai-leadflow/shared';

assert.equal(process.env.PGHOST, '127.0.0.1');
assert.equal(process.env.PGPORT, '55774');
assert.equal(process.env.PGDATABASE, 'leadflow_queue_test');
const work = resolve(process.argv[2]);
const { Miniflare } = createRequire(join(work, 'package.json'))('miniflare');
const config = JSON.parse(readFileSync('wrangler.jsonc', 'utf8'));
const src = readFileSync(config.main, 'utf8');
const origin = 'https://api-fixture.invalid',
  cors = 'https://ui-fixture.invalid';
const rest = 'http://127.0.0.1:55775';
const secret = () => randomBytes(32).toString('hex');
const signing = secret(),
  password = secret();
const org = randomUUID(),
  owner = randomUUID(),
  sales = randomUUID(),
  other = randomUUID(),
  lead = randomUUID();
const {publicKey, privateKey} = generateKeyPairSync('ec', {namedCurve:'P-256'});
function jwt(sub = owner, overrides = {}, key = privateKey) {
  const enc = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const data =
    enc({ alg: typeof key === 'string' ? 'HS256' : 'ES256', typ: 'JWT', kid: 'fixture' }) +
    '.' +
    enc({
      sub,
      iss: origin + '/auth/v1',
      aud: 'authenticated',
      role: 'authenticated',
      exp: Math.floor(Date.now() / 1000) + 1200,
      ...overrides,
    });
  if (typeof key !== 'string') return data + '.' + sign('sha256', Buffer.from(data), { key, dsaEncoding:'ieee-p1363' }).toString('base64url');
  return data + '.' + createHmac('sha256', key).update(data).digest('base64url');
}
const service = jwt(randomUUID(), { role: 'service_role' }, signing),
  auth = jwt();
const db = new pg.Client();
let responseBytes = 0;
let gateway,
  mf,
  monitor,
  upstreams = 0,
  failStats = false;
const query = async (sql, ...values) => (await db.query(sql, values)).rows;
async function setup() {
  await db.connect();
  assert.ok((await query("select to_regclass('public.poc71_local_only') marker"))[0].marker);
  await query("alter role poc_gateway password '" + password + "'");
  gateway = spawn(join(work, 'pgr13/postgrest.exe'), [], {
    cwd: work,
    windowsHide: true,
    stdio: 'ignore',
    env: {
      SystemRoot: process.env.SystemRoot,
      Path: 'C:/Program Files/PostgreSQL/17/bin;' + process.env.SystemRoot + '/System32',
      PGRST_DB_URI: 'postgres://poc_gateway:' + password + '@127.0.0.1:55774/leadflow_queue_test',
      PGRST_JWT_SECRET: signing,
      PGRST_DB_ANON_ROLE: 'anon',
      PGRST_SERVER_HOST: '127.0.0.1',
      PGRST_SERVER_PORT: '55775',
    },
  });
  for (let i = 0; i < 100; i++) {
    assert.equal(gateway.exitCode, null);
    const r = await fetch(rest + '/rpc/delivery_stats', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + service, 'content-type': 'application/json' },
      body: JSON.stringify({ p_org: org }),
      redirect: 'error',
    }).catch(() => null);
    if (r?.ok && (await r.json()).organizationId === org) break;
    if (i === 99) throw Error('PostgREST unavailable');
    await delay(100);
  }
  mf = new Miniflare({
    host: '127.0.0.1',
    port: 0,
    workers: [
      {
        name: 'api',
        modules: [{ type: 'ESModule', path: 'http.js', contents: src }],
        compatibilityDate: config.compatibility_date,
        compatibilityFlags: config.compatibility_flags,
        bindings: {
          SUPABASE_URL: origin,
          SUPABASE_JWT_ALG: 'ES256',
          SUPABASE_SERVICE_ROLE_KEY: service,
          CORS_ORIGIN: cors,
          AI_ENABLED: 'true',
          AI_MODEL: 'fixture',
          AI_API_KEY: 'simulated-ai-key',
          AI_BASE_URL: 'https://fixture.invalid/v1',
        },
        outboundService: async (req) => {
          const url = new URL(req.url);
          if (url.href === origin + '/auth/v1/.well-known/jwks.json') return Response.json({ keys: [{ ...publicKey.export({format:'jwk'}), kid:'fixture', alg:'ES256' }] });
          if (url.href === 'https://fixture.invalid/v1/chat/completions') {
            const data = {
              score: 88,
              customerIntent: 'Purchase',
              summary: 'Interested',
              recommendedNextAction: 'Reply',
              subject: 'Pilot',
              body: 'Hi Taylor',
            };
            return Response.json({ choices: [{ message: { content: JSON.stringify(data) } }] });
          }
          if (url.origin !== origin || !url.pathname.startsWith('/rest/v1/'))
            throw Error('Outbound denied');
          upstreams++;
          if (failStats && url.pathname.endsWith('/delivery_stats'))
            return Response.json({ message: 'fixture-internal' }, { status: 500 });
          const res = await fetch(rest + url.pathname.slice(8) + url.search, {
            method: req.method,
            headers: Object.fromEntries(
              [...req.headers].filter(
                ([k]) =>
                  ![
                    'host',
                    'connection',
                    'content-length',
                    'transfer-encoding',
                    'accept-encoding',
                  ].includes(k),
              ),
            ),
            body: ['GET', 'HEAD'].includes(req.method) ? undefined : await req.arrayBuffer(),
            redirect: 'error',
          });
          return new Response(
            req.method === 'HEAD' || res.status === 204 ? null : await res.arrayBuffer(),
            { status: res.status, headers: res.headers },
          );
        },
      },
    ],
  });
  await query(
    'insert into auth.users(id,email) values($1,$2),($3,$4)',
    owner,
    owner + '@example.org',
    sales,
    sales + '@example.org',
  );
  for (const id of [org, other])
    await query("insert into organizations(id,name,slug) values($1,'Local',$2)", id, id);
  await query(
    "insert into organization_members(organization_id,user_id,role) values($1,$2,'Owner'),($1,$3,'Sales Representative')",
    org,
    owner,
    sales,
  );
  await query(
    "insert into leads(id,organization_id,full_name,email,company) values($1,$2,'Focus','test@example.org','Company')",
    lead,
    org,
  );
  await query(
    "insert into leads(organization_id,full_name,email,company) select $1,'Test '||i,i||'@example.org','Example' from generate_series(1,99) i",
    org,
  );
  await query(
    "insert into leads(organization_id,full_name,email,company) values($1,'Foreign','foreign@example.org','Foreign')",
    other,
  );
}
async function drafts(n, body = 'Text') {
  return query(
    `with msgs as (
    insert into follow_up_messages(organization_id,lead_id,message_type,subject,body,channel,recipient)
    select $1,$2,'Follow-up','Subject',$4,'email','test@example.org' from generate_series(1,$3::int)
    returning id,review_version), approvals as (
    insert into approval_queue(organization_id,lead_id,message_id,content_hash)
    select $1,$2,id,encode(digest(E'Subject\\n'||$4,'sha256'),'hex') from msgs returning id,message_id)
    select a.id,m.review_version as "expectedVersion" from approvals a join msgs m on m.id=a.message_id`,
    org,
    lead,
    n,
    body,
  );
}
let assertions = 0;
async function request(
  path,
  status = 200,
  { token = auth, method = 'GET', body, headers = {}, schema } = {},
) {
  const res = await mf.dispatchFetch('http://localhost' + path, {
    method,
    headers: {
      ...(token ? { authorization: 'Bearer ' + token } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const raw = await res.text();
  responseBytes = Buffer.byteLength(raw);
  if (raw.includes(service) || raw.includes(signing) || raw.includes('fixture-internal'))
    throw Error('Sensitive response');
  assert.equal(
    res.status,
    status,
    method + ' ' + path + ' expected ' + status + ' got ' + res.status,
  );
  if (status >= 400) assert.ok(JSON.parse(raw).error.code);
  assertions++;
  return { value: schema ? schema.parse(JSON.parse(raw)) : undefined, headers: res.headers };
}
const leadPath = '/api/leads/' + org,
  approval = '/api/approvals/' + org,
  automation = '/api/automations/' + org;
const analytics = '/api/analytics/overview',
  tenant = { 'x-organization-id': org };
const post = (path, body, status = 200, token = auth, schema) =>
  request(path, status, { method: 'POST', body, token, schema });
const approve = ({ id, expectedVersion }, status = 200, token = auth) =>
  post(
    approval + '/' + id + '/approve',
    { expectedVersion },
    status,
    token,
    status === 200 ? S.ApprovalMutationResponseSchema : undefined,
  );
async function test() {
  await request('/health', 200, { schema: S.HealthCheckResponseSchema });
  const me = '/api/auth/me';
  for (const token of [
    null,
    jwt(owner, {}, secret()),
    jwt(owner, { iss: 'https://wrong.invalid' }),
    jwt(owner, { aud: 'wrong' }),
    jwt(owner, { exp: 1 }),
  ])
    await request(me, 401, { token });
  assert.equal(
    (await request(me, 200, { schema: S.CurrentUserResponseSchema })).value.user.id,
    owner,
  );
  const preflight = await request(leadPath, 204, {
    method: 'OPTIONS',
    headers: { origin: cors, 'access-control-request-method': 'GET' },
  });
  assert.equal(preflight.headers.get('access-control-allow-origin'), cors);
  assert.equal(
    (await request(me, 200, { headers: { origin: 'https://other.invalid' } })).headers.get(
      'access-control-allow-origin',
    ),
    null,
  );
  await request('/api/missing', 404);
  await request('/api/orgs/' + org + '/members/me', 200, { schema: S.MemberListResponseSchema });
  await request('/api/leads/' + other, 403);
  await request(leadPath + '/' + lead + '/qualify', 401, { method: 'POST', token: null, body: {} });
  await request(leadPath + '?pageSize=101', 400);
  await request(leadPath + '/' + randomUUID(), 404);
  await post(leadPath, '{', 400);
  await post(leadPath, { value: 'x'.repeat(103000) }, 413);
  const list = (
    await request(leadPath + '?pageSize=100', 200, { schema: S.LeadListResponseSchema })
  ).value;
  assert.equal(list.data.length, 100);
  assert.ok(list.data.every((l) => l.organizationId === org));
  assert.equal(
    (await request(leadPath + '/' + lead, 200, { schema: S.LeadDetailResponseSchema })).value.id,
    lead,
  );
  await request(analytics, 403, { headers: { 'x-organization-id': other } });
  assert.equal(
    (await request(analytics, 200, { headers: tenant, schema: S.AnalyticsOverviewResponseSchema }))
      .value.organizationId,
    org,
  );
  const [d] = await drafts(1);
  await approve(d, 403, jwt(sales));
  await approve({ ...d, expectedVersion: randomUUID() }, 409);
  const review = approval + '/' + d.id;
  const before = (await request(review, 200, { schema: S.ApprovalDetailResponseSchema })).value;
  assert.equal(before.message.reviewVersion, d.expectedVersion);
  const edited = (
    await request(review, 200, {
      method: 'PATCH',
      body: { expectedVersion: d.expectedVersion, body: 'Updated review' },
      schema: S.ApprovalMutationResponseSchema,
    })
  ).value;
  assert.notEqual(edited.message.reviewVersion, d.expectedVersion);
  await approve(d, 409);
  await post(review + '/reject', { expectedVersion: d.expectedVersion }, 409);
  const execute = { approvalId: d.id, idempotencyKey: 'approval-' + d.id };
  await post(automation + '/execute', execute, 409);
  const approved = (await approve({ ...d, expectedVersion: edited.message.reviewVersion })).value;
  assert.equal(approved.approval.status, 'approved');
  assert.equal(approved.message.recipient, 'test@example.org');
  assert.equal(approved.message.channel, 'email');
  const run = (await post(automation + '/execute', execute, 202, auth, S.DeliveryCommandSchema))
    .value;
  assert.equal(
    (await post(automation + '/execute', execute, 200, auth, S.DeliveryCommandSchema)).value
      .executionId,
    run.executionId,
  );
  await request(approval, 200, { schema: S.ApprovalListResponseSchema });
  const empty = (
    await request(approval + '?page=2&pageSize=1&status=approved', 200, {
      schema: S.ApprovalListResponseSchema,
    })
  ).value;
  assert.deepEqual(empty.items, []);
  assert.equal(empty.pagination.total, 1);
  const wf = (
    await request(automation + '/workflows', 200, { schema: S.WorkflowListResponseSchema })
  ).value;
  assert.ok(wf.length && wf.every((w) => w.organizationId === org));
  await request(automation + '/executions', 200, { schema: S.ExecutionListResponseSchema });
  await request(automation + '/executions/' + run.executionId, 200, {
    schema: S.ExecutionStatusResponseSchema,
  });
  await request(automation + '/stats', 200, { schema: S.AutomationStatsSchema });
  failStats = true;
  await request(automation + '/stats', 500);
  failStats = false;
  const ip = '192.0.2.1';
  for (let i = 0; i < 12; i++)
    await request('/api/public/leads', i === 10 ? 429 : 400, {
      method: 'POST',
      body: {},
      headers: {
        'cf-connecting-ip': i === 11 ? '192.0.2.2' : ip,
        'x-forwarded-for': '198.51.100.' + i,
      },
    });
  const [moved, switched] = await drafts(2);
  await query("update leads set email='moved@example.org' where id=$1", lead);
  await approve(moved, 409);
  await query("update leads set email='test@example.org' where id=$1", lead);
  await query(
    "update follow_up_messages set channel='whatsapp' where id=(select message_id from approval_queue where id=$1)",
    switched.id,
  );
  await approve(switched, 409);
  await request('/api/approvals/' + other + '/' + d.id, 403);
  console.log('PASS HTTP checks', assertions);
  return { run, d };
}

// A dedicated workerd process, measured from outside the isolate. Kernel +
// user CPU ticks over a batch avoid classifying PostgREST waits as CPU time.
async function benchmark({ d, run }) {
  const ps = `
    $p=@(Get-Process -Name workerd | Where-Object {$_.Path.StartsWith($env:POC_ROOT,[StringComparison]::OrdinalIgnoreCase)})
    if($p.Count -ne 1){exit 2}
    $worker=$p[0]
    while($null -ne [Console]::ReadLine()){
      $worker.Refresh()
      [Console]::WriteLine($worker.TotalProcessorTime.Ticks)
    }`;
  monitor = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
    windowsHide: true,
    env: {
      SystemRoot: process.env.SystemRoot,
      POC_ROOT: join(work, 'node_modules') + '\\',
      Path: process.env.Path,
    },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const lines = createInterface({ input: monitor.stdout })[Symbol.asyncIterator]();
  async function cpu() {
    monitor.stdin.write('tick\n');
    const { value } = await lines.next();
    assert.match(value, /^\d+$/);
    return Number(value) / 10000;
  }
  await cpu();
  const large = process.argv.includes('--large');
  const rows = await drafts(100, large ? 'x'.repeat(5000) : 'Text');
  let next = 0;
  const get = (path, headers) => () => request(path, 200, { headers });
  const tests = large
    ? { large15: get(approval + '?pageSize=15'), large20: get(approval + '?pageSize=20') }
    : {
        auth: get('/api/auth/me'),
        leads15: get(leadPath + '?pageSize=15'),
        leads100: get(leadPath + '?pageSize=100'),
        leadDetail: get(leadPath + '/' + lead),
        analytics: get(analytics, tenant),
        approvalList: get(approval + '?pageSize=15'),
        approvalMax: get(approval + '?pageSize=20'),
        review: get(approval + '/' + d.id),
        workflows: get(automation + '/workflows'),
        executions: get(automation + '/executions'),
        executionDetail: get(automation + '/executions/' + run.executionId),
        approve: () => approve(rows[next++]),
      };
  for (const [name, call] of Object.entries(tests)) {
    if (
      process.argv.includes('--reviews') &&
      !['approvalList', 'review', 'approvalMax'].includes(name)
    )
      continue;
    if (process.argv.includes('--detail') && name !== 'review') continue;
    for (let i = 0; i < 4; i++) await call();
    const batches = [],
      times = [];
    const startCalls = upstreams;
    for (let b = 0; b < 12; b++) {
      const before = await cpu();
      for (let i = 0; i < 8; i++) {
        const start = performance.now();
        await call();
        times.push(performance.now() - start);
      }
      batches.push(((await cpu()) - before) / 8);
    }
    times.sort((a, b) => a - b);
    batches.sort((a, b) => a - b);
    console.log(
      name,
      'CPU mean/median/p95/max (8-request batches)',
      [
        batches.reduce((a, b) => a + b, 0) / 12,
        (batches[5] + batches[6]) / 2,
        batches[11],
        batches.at(-1),
      ]
        .map((x) => x.toFixed(2))
        .join('/'),
      'wall',
      times[47].toFixed(2),
      times[91].toFixed(2),
      'bytes',
      responseBytes,
      'fetches',
      (upstreams - startCalls) / 96,
    );
  }
}
try {
  await setup();
  if (process.argv.includes('--journey'))
    await (
      await import('./journey.mjs')
    ).journey({ post, request, query, org, auth, work, service, S });
  const fixture =
    process.argv.includes('--journey') || process.argv.includes('--large') ? {} : await test();
  if (process.argv.includes('--bench')) await benchmark(fixture);
} finally {
  monitor?.kill();
  await mf?.dispose();
  gateway?.kill();
  await db.end();
}
