// Isolated integration harness. Run only with disposable PG and local tools.
import { createRequire } from 'node:module';
import { randomUUID, randomBytes, createHmac } from 'node:crypto';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { setTimeout as delay } from 'node:timers/promises';
import { build } from 'esbuild';
import pg from 'pg';
const work = resolve(process.argv[2]);
const { Miniflare } = createRequire(join(work, 'package.json'))('miniflare');
const origin = 'http://127.0.0.1:55772',
  edge = 'http://127.0.0.1:55773';
const secret = () => randomBytes(32).toString('hex');
const signing = secret(),
  wake = secret();
function jwt(role, sub = randomUUID()) {
  const enc = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const body =
    enc({ alg: 'HS256', typ: 'JWT' }) +
    '.' +
    enc({
      sub,
      role,
      iss: origin + '/auth/v1',
      aud: 'authenticated',
      exp: Math.floor(Date.now() / 1000) + 600,
    });
  return body + '.' + createHmac('sha256', signing).update(body).digest('base64url');
}
const token = jwt('service_role');
const common = {
  bundle: true,
  write: false,
  format: 'esm',
  target: 'es2022',
  minify: true,
  logLevel: 'silent',
};
const http = (
  await build({
    ...common,
    entryPoints: ['poc/phase-7.1/http.ts'],
    platform: 'node',
    plugins: [
      {
        name: 'no-terminal',
        setup(b) {
          b.onResolve({ filter: /^(node:)?tty$/ }, () => ({ path: 'tty', namespace: 'poc' }));
          b.onLoad({ filter: /.*/, namespace: 'poc' }, () => ({
            contents: 'exports.isatty=()=>false',
          }));
        },
      },
    ],
    external: ['cloudflare:node'],
    banner: {
      js: "import {createRequire} from 'node:module';const load=createRequire('/http.js');const require=id=>load(id).default??load(id);",
    },
  })
).outputFiles[0];
const fn = (await build({ ...common, entryPoints: ['poc/phase-7.1/edge.ts'], platform: 'browser' }))
  .outputFiles[0];
console.log('bundle bytes workerd / Deno', http.contents.length, fn.contents.length);
const mf = new Miniflare({
  host: '127.0.0.1',
  port: 0,
  workers: [
    {
      name: 'api',
      modules: [{ type: 'ESModule', path: 'http.js', contents: http.text }],
      compatibilityDate: '2025-10-01',
      compatibilityFlags: ['nodejs_compat', 'nodejs_compat_populate_process_env'],
      bindings: {
        SUPABASE_URL: origin,
        SUPABASE_SERVICE_ROLE_KEY: token,
        SUPABASE_JWT_SECRET: signing,
      },
      outboundService: async (req) => {
        const url = new URL(req.url);
        if (url.origin !== origin || !url.pathname.startsWith('/rest/v1/'))
          throw Error('Outbound disabled');
        const response = await fetch(origin + url.pathname.slice(8) + url.search, {
          method: req.method,
          headers: Object.fromEntries(
            [...req.headers].filter(
              ([k]) => !['host', 'content-length', 'connection', 'transfer-encoding'].includes(k),
            ),
          ),
          body: ['GET', 'HEAD'].includes(req.method) ? undefined : await req.arrayBuffer(),
          redirect: 'error',
        });
        return new Response(await response.arrayBuffer(), {
          status: response.status,
          headers: response.headers,
        });
      },
    },
  ],
});
const pool = new pg.Pool({ max: 4 }),
  children = [];
const org = randomUUID(),
  owner = randomUUID(),
  sales = randomUUID(),
  lead = randomUUID();
async function one(sql, ...args) {
  return (await pool.query(sql, args)).rows[0];
}
const api = (path, options) => mf.dispatchFetch('http://localhost' + path, options);
try {
  const health = await api('/health');
  assert.equal(health.status, 200);
  assert.equal((await health.json()).status, 'ok');
  assert.equal((await api('/api/auth/me')).status, 401);
  const signed = await api('/api/auth/me', {
    headers: { authorization: 'Bearer ' + jwt('authenticated', owner) },
  });
  assert.equal(signed.status, 200);
  assert.equal((await signed.json()).user.id, owner);
  console.log('PASS workerd health, missing JWT, signed identity');
  assert.equal(process.env.PGHOST, '127.0.0.1');
  assert.equal(process.env.PGPORT, '55771');
  assert.equal(process.env.PGDATABASE, 'leadflow_queue_test');
  assert.ok((await one("select to_regclass('public.poc71_local_only') as marker")).marker);
  const gatewayPassword = secret();
  await one("alter role poc_gateway password '" + gatewayPassword + "'");
  function launch(exe, args, env) {
    const child = spawn(join(work, exe), args, {
      cwd: work,
      windowsHide: true,
      stdio: 'ignore',
      env: {
        SystemRoot: process.env.SystemRoot,
        Path: 'C:/Program Files/PostgreSQL/17/bin;' + process.env.SystemRoot + '/System32',
        TEMP: process.env.TEMP,
        ...env,
      },
    });
    children.push(child);
    return child;
  }
  async function ready(child, url) {
    for (let i = 0; i < 100; i++) {
      if (child.exitCode !== null) throw Error('Local server exited ' + child.exitCode);
      try {
        await fetch(url, { signal: AbortSignal.timeout(500) });
        return;
      } catch {
        await delay(100);
      }
    }
    throw Error('Local server not ready');
  }
  const gateway = launch('pgr13/postgrest.exe', [], {
    PGRST_DB_URI:
      'postgres://poc_gateway:' + gatewayPassword + '@127.0.0.1:55771/leadflow_queue_test',
    PGRST_JWT_SECRET: signing,
    PGRST_DB_ANON_ROLE: 'anon',
    PGRST_SERVER_HOST: '127.0.0.1',
    PGRST_SERVER_PORT: '55772',
  });
  await ready(gateway, origin);
  // The port can open before PostgREST has finished building its schema cache.
  for (let i = 0; i < 50; i++) {
    const probe = await fetch(origin + '/rpc/delivery_stats', {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + token,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ p_org: org }),
      redirect: 'error',
    });
    if (probe.ok) {
      assert.equal((await probe.json()).organizationId, org);
      break;
    }
    if (i === 49) throw Error('PostgREST readiness HTTP ' + probe.status);
    await delay(100);
  }
  const bundle = join(work, 'local-edge.mjs');
  writeFileSync(bundle, fn.contents);
  const deno = launch(
    'node_modules/@deno/win32-x64/deno.exe',
    [
      'run',
      '--no-config',
      '--no-prompt',
      '--no-lock',
      '--cached-only',
      '--allow-env=POC_ORG,POC_TOKEN,POC_WAKE',
      '--allow-net=127.0.0.1:55772,127.0.0.1:55773',
      bundle,
    ],
    {
      POC_ORG: org,
      POC_TOKEN: token,
      POC_WAKE: wake,
      DENO_DIR: join(work, 'cache'),
      DENO_NO_UPDATE_CHECK: '1',
    },
  );
  await ready(deno, edge);
  assert.equal((await fetch(edge + '/tick', { method: 'POST' })).status, 403);
  async function tick(mode = 'tick', status = 200) {
    const r = await fetch(edge + '/' + mode, {
      method: 'POST',
      headers: { authorization: 'Bearer ' + wake },
      signal: AbortSignal.timeout(80000),
    });
    assert.equal(r.status, status, 'edge ' + mode);
    return r.json();
  }
  assert.equal((await tick()).processed, false);
  console.log('PASS Deno restricted wake-up, PostgREST idle claim');
  await one(
    'insert into auth.users(id,email) values($1,$2),($3,$4)',
    owner,
    owner + '@example.org',
    sales,
    sales + '@example.org',
  );
  await one("insert into organizations(id,name,slug) values($1,'Local test',$1::uuid::text)", org);
  await one(
    "insert into organization_members(organization_id,user_id,role) values($1,$2,'Owner'),($1,$3,'Sales Representative')",
    org,
    owner,
    sales,
  );
  await one(
    "insert into leads(id,organization_id,full_name,email,company) values($1,$2,'Test','test@example.org','Company')",
    lead,
    org,
  );
  async function draft() {
    const id = randomUUID(),
      message = randomUUID();
    await one(
      "insert into follow_up_messages(id,organization_id,lead_id,message_type,subject,body,channel,recipient) values($1,$2,$3,'Follow-up','Subject','Text','email','test@example.org')",
      message,
      org,
      lead,
    );
    const v = (await one('select review_version from follow_up_messages where id=$1', message))
      .review_version;
    await one(
      "insert into approval_queue(id,organization_id,lead_id,message_id,content_hash) values($1,$2,$3,$4,encode(digest(E'Subject\\nText','sha256'),'hex'))",
      id,
      org,
      lead,
      message,
    );
    return { id, v };
  }
  async function post(path, data, status, actor = owner) {
    const res = await api('/api/' + path, {
      method: 'POST',
      headers: {
        authorization: 'Bearer ' + jwt('authenticated', actor),
        'content-type': 'application/json',
      },
      body: JSON.stringify(data),
    });
    const result = await res.json();
    if (res.status !== status)
      console.log('status', res.status, 'expected', status, 'code', result?.error?.code);
    assert.equal(res.status, status);
    return result;
  }
  const submit = (id, status = 202, actor = owner) =>
    post(
      'automations/' + org + '/execute',
      { approvalId: id, idempotencyKey: 'approval-' + id },
      status,
      actor,
    );
  const review = ({ id, v }, status = 200) =>
    post('approvals/' + org + '/' + id + '/approve', { expectedVersion: v }, status);
  const state = (id) =>
    one(
      'select status,attempt_count as n,jsonb_array_length(attempts) as history,due_at>now() as delayed from automation_executions where id=$1',
      id,
    );
  const first = await draft();
  await submit(first.id, 409);
  await review({ ...first, v: randomUUID() }, 409);
  await review(first);
  await submit(first.id, 403, sales);
  await submit(first.id, 403, randomUUID());
  const { executionId } = await submit(first.id);
  assert.equal((await submit(first.id, 200)).executionId, executionId);
  assert.equal((await state(executionId)).status, 'pending');
  console.log(
    'PASS workerd -> PostgREST: pending blocked, stale review, approval, RBAC, nonmember, idempotent enqueue',
  );
  const competing = await Promise.all([tick(), tick()]);
  assert.equal(competing.filter((x) => x.processed).length, 1);
  const done = await state(executionId);
  assert.equal(done.status, 'success');
  assert.equal(done.n, 1);
  assert.equal(done.history, 1);
  assert.equal((await tick()).simulatedCalls, 1);
  console.log('PASS two wakes, one claim, one simulated acceptance, one execution history entry');
  async function enqueue() {
    const d = await draft();
    await review(d);
    return { approval: d.id, id: (await submit(d.id)).executionId };
  }
  const expire = (id) =>
    one("update automation_executions set lease_until=now()-interval '1 second' where id=$1", id);
  const advance = (id) => one('update automation_executions set due_at=now() where id=$1', id);
  const claim = async () =>
    (await one("select claim_delivery($1,$2,array['email']) as job", randomUUID(), org)).job;
  const revoked = await enqueue();
  const claimed = await claim();
  assert.equal(claimed.id, revoked.id);
  await post('approvals/' + org + '/' + revoked.approval + '/revoke', {}, 200);
  assert.equal(
    (await one('select begin_delivery($1,$2) as result', claimed.id, claimed.token)).result,
    null,
  );
  assert.notEqual((await state(claimed.id)).status, 'success');
  assert.equal((await tick()).simulatedCalls, 1);
  console.log('PASS revocation between claim and authorization prevented dispatch');
  const before = await enqueue(),
    abandoned = await claim();
  assert.equal(abandoned.id, before.id);
  await expire(before.id);
  await tick();
  const backoff = await state(before.id);
  assert.equal(backoff.status, 'pending');
  assert.equal(backoff.delayed, true);
  await advance(before.id);
  assert.equal((await tick()).simulatedCalls, 2);
  assert.equal((await state(before.id)).status, 'success');
  assert.equal((await state(before.id)).history, 2);
  assert.equal(
    (await one('select begin_delivery($1,$2) as result', before.id, abandoned.token)).result,
    null,
  );
  console.log('PASS pre-send crash recovery, delayed retry, old token fenced');
  const lost = await enqueue();
  assert.equal((await tick('lost-result', 503)).simulatedCalls, 3);
  assert.equal((await state(lost.id)).status, 'running');
  await expire(lost.id);
  assert.equal((await tick()).simulatedCalls, 3);
  assert.equal((await state(lost.id)).status, 'uncertain');
  await post('automations/' + org + '/' + lost.id + '/retry', {}, 409);
  const timeout = await enqueue(),
    start = performance.now();
  assert.equal((await tick('timeout')).simulatedCalls, 4);
  const ms = Math.round(performance.now() - start);
  assert.ok(ms >= 14500 && ms < 30000);
  console.log('PASS provider abort in ms', ms);
  assert.equal((await state(timeout.id)).status, 'uncertain');
  assert.equal((await tick()).processed, false);
  console.log(
    'PASS lost result and transport timeout quarantined, retry refused, zero repeat calls',
  );
  const limited = await enqueue();
  await tick('retryable');
  assert.equal((await state(limited.id)).delayed, true);
  await advance(limited.id);
  assert.equal((await tick()).simulatedCalls, 6);
  assert.equal((await state(limited.id)).status, 'success');
  console.log('PASS simulated HTTP 429 -> backoff -> success');

  const changed = await enqueue();
  await one("update leads set email='changed@example.org' where id=$1", lead);
  assert.equal((await tick()).simulatedCalls, 6);
  assert.equal((await state(changed.id)).status, 'failed');
  console.log('PASS changed recipient blocked, no provider call');
} finally {
  for (const child of children) child.kill();
  await mf.dispose();
  await pool.end();
}
