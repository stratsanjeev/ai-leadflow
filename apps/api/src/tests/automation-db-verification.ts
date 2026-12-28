// Dedicated disposable local database only. Never run against a development or hosted queue.
import { strict as assert } from 'node:assert';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

if (process.env.PGHOST !== '127.0.0.1' || process.env.PGDATABASE !== 'leadflow_queue_test') {
  throw new Error('Use the disposable local leadflow_queue_test database');
}
const pool = new pg.Pool({ max: 12 });
const service = new pg.Pool({ max: 12, options: '-c role=service_role' });
const org = randomUUID(),
  owner = randomUUID(),
  sales = randomUUID(),
  lead = randomUUID();
const other = randomUUID();
async function one(sql: string, ...args: unknown[]) {
  return (await pool.query(sql, args)).rows[0];
}
async function rpc(name: string, ...args: unknown[]) {
  return (
    await service.query(
      'select ' + name + '(' + args.map((_, i) => '$' + (i + 1)).join(',') + ') as value',
      args,
    )
  ).rows[0].value;
}
async function version(id: string) {
  return (
    await one(
      'select review_version from follow_up_messages where id=(select message_id from approval_queue where id=$1)',
      id,
    )
  ).review_version;
}
async function draft(approve = true) {
  const msg = randomUUID(),
    id = randomUUID();
  await one(
    `insert into follow_up_messages(id,organization_id,lead_id,message_type,subject,body,channel,recipient)
    values($1,$2,$3,'Follow-up','Subject','Text','email','test@example.org')`,
    msg,
    org,
    lead,
  );
  await one(
    `insert into approval_queue(id,organization_id,lead_id,message_id,content_hash)
    values($1,$2,$3,$4,encode(digest(E'Subject\\nText','sha256'),'hex'))`,
    id,
    org,
    lead,
    msg,
  );
  if (approve)
    assert.equal(
      (await rpc('transition_approval', id, org, owner, 'approved', null, await version(id))).ok,
      true,
    );
  return id;
}
const queue = (id: string, due: string | null = null) =>
  rpc('queue_delivery', org, owner, id, id, due, due ? 'Asia/Kathmandu' : null);
const claim = () => rpc('claim_delivery', randomUUID(), org, ['email']);
const begin = (j: { id: string; token: string }) => rpc('begin_delivery', j.id, j.token);
const finish = (j: { id: string; token: string }, outcome: string) =>
  rpc(
    'finish_delivery',
    j.id,
    j.token,
    outcome,
    outcome === 'accepted' ? null : 'test',
    outcome === 'accepted' ? 'provider-id' : null,
  );
const state = (id: string) =>
  one(
    'select status,attempt_count,attempts,due_at>now() as delayed from automation_executions where id=$1',
    id,
  );
const expire = (id: string) =>
  one("update automation_executions set lease_until=now()-interval '1 second' where id=$1", id);
const advance = (id: string) =>
  one('update automation_executions set due_at=now() where id=$1', id);
const manage = (id: string, action: string) => rpc('manage_delivery', org, owner, id, action);
try {
  assert.equal(
    (await one('select count(*)::int n from automation_executions')).n,
    0,
    'Fresh test DB required',
  );
  await one(
    'insert into auth.users(id,email) values($1,$2),($3,$4)',
    owner,
    'owner@example.org',
    sales,
    'sales@example.org',
  );
  await one(
    "insert into organizations(id,name,slug) values($1,'Test',$2),($3,'Other',$4)",
    org,
    org,
    other,
    other,
  );
  await one(
    `insert into organization_members(organization_id,user_id,role)
    values($1,$2,'Owner'),($1,$3,'Sales Representative'),($4,$2,'Owner')`,
    org,
    owner,
    sales,
    other,
  );
  await one(
    `insert into leads(id,organization_id,full_name,email,company)
    values($1,$2,'Test','test@example.org','Company')`,
    lead,
    org,
  );
  // Verify the public RPC boundary, including the renamed pre-version overload.
  for(const [signature,allowed] of [
    ['transition_approval(uuid,uuid,uuid,text,text,uuid)',true],
    ['edit_draft(uuid,uuid,uuid,text,text,uuid)',true],
    ['edit_draft_internal(uuid,uuid,uuid,text,text)',false],
    ['transition_review_internal(uuid,uuid,uuid,text,text)',false],
    ['invite_member(uuid,uuid,uuid,text,text)',true],
    ['delivery_stats(uuid)',true],
    ['analytics_overview(uuid,timestamptz,timestamptz)',true],
    ['delivery_stats_internal(uuid)',false],
    ['analytics_overview_internal(uuid,timestamptz,timestamptz)',false],
  ] as const){
    for(const role of ['anon','authenticated','service_role']){
      assert.equal((await one("select has_function_privilege($1,$2,'EXECUTE') ok",role,'public.'+signature)).ok,
        allowed && role==='service_role',role+' '+signature);
    }
  }
  assert.equal((await rpc('delivery_stats',org)).organizationId,org);
  assert.equal((await rpc('analytics_overview',org,null,null)).organizationId,org);

  // Confirm actual blocking via pg_blocking_pids, not a timing assumption.
  async function contend(hold:string, args:unknown[], sql:string, params:unknown[], rollback=false){
    const writer=await pool.connect(), waiter=await service.connect();
    try{
      await writer.query('begin');
      const held=await writer.query(hold,args);
      if(held.rows[0]?.result) assert.equal(held.rows[0].result.ok,true);
      const pid=(await waiter.query('select pg_backend_pid() pid')).rows[0].pid;
      await waiter.query("set statement_timeout='8s'");
      const pending=waiter.query(sql,params);
      // Observe rejected queries immediately, even when the lock assertion fails.
      void pending.catch(()=>{});
      let blocked=false;
      for(let i=0;i<100;i++){
        if((await one('select cardinality(pg_blocking_pids($1))>0 blocked',pid)).blocked){blocked=true;break;}
        await new Promise(resolve=>setTimeout(resolve,20));
      }
      await writer.query(rollback?'rollback':'commit');
      const result=await pending;
      assert.ok(blocked,'expected a PostgreSQL row lock');
      return result.rows[0].result;
    }finally{
      await writer.query('rollback');writer.release();waiter.release(true);
    }
  }
  const reviewer=randomUUID();
  await one("insert into auth.users(id,email) values($1,'reviewer@example.org')",reviewer);
  await one("insert into organization_members(organization_id,user_id,role) values($1,$2,'Admin')",org,reviewer);
  const decision="select public.transition_approval($1,$2,$3,$4,null,$5) result";
  for(const [first,last,rollback] of [['approved','rejected',false],['rejected','approved',false],['approved','approved',false],['approved','rejected',true]] as const){
    const id=await draft(false),v=await version(id);
    assert.equal((await rpc('transition_approval',id,other,owner,first,null,v)).error,'not_found');
    assert.equal((await rpc('edit_draft',id,other,owner,null,'foreign',v)).error,'not_found');
    const second=await contend(decision,[id,org,owner,first,v],decision,[id,org,last==='rejected'?sales:reviewer,last,v],rollback);
    if(rollback) assert.equal(second.ok,true);
    else assert.equal(second.error,'invalid_state');
    const expected=rollback?last:first;
    const result=await one(`select a.status,m.status as message,
      (select count(*)::int from approval_history where approval_id=a.id) as events
      from approval_queue a join follow_up_messages m on m.id=a.message_id where a.id=$1`,id);
    assert.deepEqual(result,{status:expected,message:expected,events:1});
  }
  console.log('PASS RPC privileges, tenant isolation, review lock contention, single history and rollback');

  const actor=randomUUID(),target=randomUUID(),grant=randomUUID(),email=target+'@example.org';
  await one('insert into auth.users(id,email) values($1,$2),($3,$4)',actor,actor+'@example.org',target,email);
  const insertActor="insert into organization_members(id,organization_id,user_id,role) values($1,$2,$3,'Admin')";
  await one(insertActor,grant,org,actor);
  const invite="select public.invite_member($1,$2,$3,$4,$5) result";
  const args=[org,actor,grant,email,'Sales Representative'];
  const targetCount=async()=> (await one('select count(*)::int n from organization_members where user_id=$1',target)).n;
  assert.equal((await rpc('invite_member',other,...args.slice(1))).error,'FORBIDDEN');
  assert.equal((await rpc('invite_member',org,actor,grant,email,'Owner')).error,'INVALID_ROLE');
  assert.equal((await rpc('invite_member',org,actor,grant,'absent@example.org','Admin')).error,'NOT_FOUND');
  assert.equal((await contend("update organization_members set role='Sales Representative' where id=$1",[grant],invite,args)).error,'FORBIDDEN');
  await one("update organization_members set role='Admin' where id=$1",grant);
  assert.equal((await contend('delete from organization_members where id=$1',[grant],invite,args)).error,'FORBIDDEN');
  const fresh=randomUUID();
  await one(insertActor,fresh,org,actor);
  assert.equal((await rpc('invite_member',...args)).error,'FORBIDDEN');
  assert.equal(await targetCount(),0);
  args[2]=fresh;
  const tx=await service.connect();
  try{
    await tx.query('begin');
    assert.equal((await tx.query(invite,args)).rows[0].result.userId,target);
    assert.equal(await targetCount(),0);
  }finally{await tx.query('rollback');tx.release()}
  assert.equal(await targetCount(),0);
  const invites=await Promise.all([rpc('invite_member',...args),rpc('invite_member',...args)]);
  assert.equal(invites.filter(r=>r.userId===target).length,1);
  assert.equal(invites.filter(r=>r.error==='ALREADY_MEMBER').length,1);
  assert.equal(await targetCount(),1);
  console.log('PASS invitation demotion, removal, rejoin, rollback, duplicate race and cross-organization denial');

  const pending = await draft(false);
  assert.equal((await queue(pending)).error, 'ineligible');
  await rpc('transition_approval', pending, org, owner, 'rejected', 'test', await version(pending));
  assert.equal((await queue(pending)).error, 'ineligible');
  const race = await draft(false);
  const seen = await version(race);
  assert.equal((await rpc('edit_draft', race, org, owner, 'Revised', 'Revised body', seen)).ok, true);
  for (const stale of [null, seen]) {
    assert.equal((await rpc('edit_draft', race, org, owner, null, 'Lost update', stale)).error, 'stale');
    assert.equal((await rpc('transition_approval', race, org, owner, 'rejected', null, stale)).error, 'stale');
  }
  assert.notEqual(await version(race), seen);
  assert.equal(
    (await rpc('transition_approval', race, org, owner, 'approved', null, seen)).error,
    'stale',
  );
  assert.equal(
    (await rpc('transition_approval', race, org, owner, 'approved', null, null)).error,
    'stale',
  );
  assert.equal(
    (await rpc('transition_approval', race, org, owner, 'approved', null, await version(race))).ok,
    true,
  );
  await assert.rejects(
    one('update approval_queue set organization_id=$1 where id=$2', other, race),
    { code: '23503' },
  );
  await assert.rejects(
    one('update approval_history set organization_id=$1 where approval_id=$2', other, race),
    { code: '23503' },
  );
  await assert.rejects(rpc('transition_review_internal', race, org, owner, 'approved', null), {
    code: '42501',
  });
  const early = await draft();
  const earlyJob = await queue(early);
  assert.equal(await rpc('claim_delivery', randomUUID(), other, ['email']), null);
  assert.equal(await rpc('claim_delivery', randomUUID(), org, ['whatsapp']), null);
  const held = await claim();
  assert.equal((await rpc('revoke_delivery', org, sales, early)).error, 'forbidden');
  assert.equal((await rpc('revoke_delivery', org, owner, early)).revoked, true);
  assert.equal(await begin(held), null);
  assert.equal((await state(earlyJob.executionId)).status, 'cancelled');
  const simultaneous = await draft();
  await queue(simultaneous);
  const live = await claim();
  const [authorized, revocation] = await Promise.all([
    begin(live),
    rpc('revoke_delivery', org, owner, simultaneous),
  ]);
  assert.equal(Boolean(authorized), !revocation.revoked);
  if (authorized) assert.equal(await finish(live, 'permanent'), true);
  const aged = await draft();
  assert.equal(
    (await queue(aged, new Date(Date.now() + 31 * 86400000).toISOString())).error,
    'expired',
  );
  const aging = await queue(aged);
  await one("update approval_queue set expires_at=now()-interval '1 hour' where id=$1", aged);
  assert.equal(await claim(), null);
  assert.equal((await state(aging.executionId)).attempts[0].code, 'approval_invalid');
  const limited = await draft();
  await queue(limited);
  const attempt = await claim();
  assert.equal((await begin(attempt)).validForMs, 5000);
  assert.equal((await rpc('revoke_delivery', org, owner, limited)).error, 'ineligible');
  await rpc('finish_delivery', attempt.id, attempt.token, 'transient', 'rate_limited', null, 120);
  assert.equal(
    (
      await one(
        "select due_at>now()+interval '110 seconds' as waited from automation_executions where id=$1",
        attempt.id,
      )
    ).waited,
    true,
  );
  await manage(attempt.id, 'cancel');
  console.log(
    'PASS version race, tenant constraints, worker scoping, expiry, revocation, retry-after and blocked history',
  );
  const id = await draft();
  assert.equal((await rpc('queue_delivery', org, sales, id, null, null)).error, 'forbidden');
  assert.equal((await rpc('queue_delivery', other, owner, id, null, null)).error, 'ineligible');
  assert.equal(
    (
      await one(
        "select has_function_privilege('authenticated','claim_delivery(uuid,uuid,text[])','execute') allowed",
      )
    ).allowed,
    false,
  );
  assert.equal(
    (await one("select has_table_privilege('authenticated','approval_queue','update') allowed"))
      .allowed,
    false,
  );
  const batch = await Promise.all(Array.from({ length: 8 }, () => queue(id)));
  assert.equal(batch.filter((r) => r.replayed === false).length, 1);
  assert.equal(new Set(batch.map((r) => r.executionId)).size, 1);
  const jobs = (await Promise.all(Array.from({ length: 8 }, claim))).filter(Boolean);
  assert.equal(jobs.length, 1);
  const job = jobs[0];
  assert.equal((await manage(job.id, 'cancel')).error, 'ineligible');
  assert.equal((await begin(job)).recipient, 'test@example.org');
  assert.equal(await begin(job), null);
  assert.equal(await finish(job, 'accepted'), true);
  assert.equal(await finish(job, 'accepted'), false);
  assert.equal((await state(job.id)).status, 'success');
  assert.equal((await one('select status from approval_queue where id=$1', id)).status, 'executed');
  assert.equal((await queue(id)).replayed, true);
  assert.equal((await rpc('delivery_stats', other)).total, 0);
  console.log(
    'PASS authorization, tenant isolation, concurrent enqueue/claim, one-shot send and completion',
  );

  const revoked = await draft();
  const revokedJob = await queue(revoked);
  await one(
    "update organization_members set role='Sales Representative' where organization_id=$1 and user_id=$2",
    org,
    owner,
  );
  assert.equal(await claim(), null);
  assert.equal((await state(revokedJob.executionId)).status, 'failed');
  await one(
    "update organization_members set role='Owner' where organization_id=$1 and user_id=$2",
    org,
    owner,
  );
  const delayed = await queue(await draft(), new Date(Date.now() + 3600000).toISOString());
  assert.equal(await claim(), null);
  assert.equal((await manage(delayed.executionId, 'cancel')).status, 'cancelled');
  const stale = await draft();
  await queue(stale);
  const staleClaim = await claim();
  await one("update leads set email='changed@example.org' where id=$1", lead);
  assert.equal(await begin(staleClaim), null);
  assert.equal((await state(staleClaim.id)).status, 'failed');
  await one("update leads set email='test@example.org' where id=$1", lead);
  for (const change of ["channel='whatsapp'", "recipient='other@example.org'"]) {
    const changed = await draft();
    await one(
      'update follow_up_messages set ' +
        change +
        ' where id=(select message_id from approval_queue where id=$1)',
      changed,
    );
    assert.equal((await queue(changed)).error, 'ineligible');
  }
  const tamper = await draft();
  await one("update approval_queue set content_hash='invalid' where id=$1", tamper);
  assert.equal((await queue(tamper)).error, 'ineligible');
  console.log('PASS scheduling, cancellation, recipient, channel and content guards');

  const reverted = await draft();
  await queue(reverted);
  const old = await claim();
  await assert.rejects(one("update follow_up_messages set body='modified' where id=(select message_id from approval_queue where id=$1)",reverted),/has been approved/);
  await one("update follow_up_messages set channel='whatsapp' where id=(select message_id from approval_queue where id=$1)",reverted);
  await one("update follow_up_messages set channel='email' where id=(select message_id from approval_queue where id=$1)",reverted);
  assert.equal(await begin(old),null);
  assert.equal((await state(old.id)).status,'failed');
  console.log('PASS immutable approved body and restored channel invalidates original approval version');
  const retry = (await queue(await draft())).executionId;
  for (let i = 1; i <= 5; i++) {
    const j = await claim();
    assert.equal(j.id, retry);
    assert.ok(await begin(j));
    assert.equal(await finish(j, 'transient'), true);
    const r = await state(retry);
    assert.equal(r.attempt_count, i);
    assert.equal(r.attempts.length, i);
    if (i < 3) {
      assert.equal(r.delayed, true);
      assert.equal(await claim(), null);
      await advance(retry);
    } else {
      assert.equal(r.status, 'failed');
      const action = await manage(retry, 'retry');
      assert.equal(i < 5 ? action.status : action.error, i < 5 ? 'pending' : 'ineligible');
    }
  }
  await queue(await draft());
  const abandoned = await claim();
  await expire(abandoned.id);
  assert.equal(await claim(), null);
  assert.equal((await state(abandoned.id)).status, 'pending');
  await advance(abandoned.id);
  const reclaimed = await claim();
  assert.equal(await begin(abandoned), null);
  assert.equal(await finish(abandoned, 'accepted'), false);
  assert.ok(await begin(reclaimed));
  await expire(reclaimed.id);
  assert.equal(await claim(), null);
  assert.equal((await state(reclaimed.id)).status, 'uncertain');
  assert.equal((await manage(reclaimed.id, 'retry')).error, 'ineligible');
  const resolve = (actor: string) =>
    rpc('reconcile_delivery', org, actor, reclaimed.id, 'accepted', 'case-123');
  assert.equal((await resolve(sales)).error, 'forbidden');
  assert.equal((await resolve(owner)).status, 'uncertain');
  assert.equal((await resolve(owner)).error, 'ineligible');
  assert.equal((await manage(reclaimed.id, 'retry')).error, 'ineligible');
  assert.equal(
    (await one('select actor_id from delivery_reconciliations where execution_id=$1', reclaimed.id))
      .actor_id,
    owner,
  );
  await assert.rejects(service.query('delete from delivery_reconciliations'), { code: '42501' });
  console.log('PASS one-time reconciliation, immutable audit and retry prohibition');
  for (const outcome of ['permanent', 'uncertain']) {
    await queue(await draft());
    const j = await claim();
    await begin(j);
    assert.equal(await finish(j, outcome), true);
    assert.equal((await manage(j.id, 'retry')).error, 'ineligible');
  }
  console.log('PASS backoff, retry ceiling, lease recovery, stale tokens and ambiguous outcomes');
} finally {
  await service.end();
  await pool.end();
}
