import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import pg from 'pg';

if (process.env.PGHOST !== '127.0.0.1' || process.env.PGDATABASE !== 'leadflow_queue_test') {
  throw new Error('Use a disposable local leadflow_queue_test database');
}
const pool = new pg.Pool();
const service = new pg.Pool({options:'-c role=service_role',max:4});
const org = randomUUID(), other = randomUUID();
const a = randomUUID(), b = randomUUID(), admin = randomUUID(), rep = randomUUID();
const change = 'select change_member_role($1,$2,$3,$4) as result';
const role = async (actor:string,target:string,value:string,tenant=org) =>
  (await service.query(change,[tenant,actor,target,value])).rows[0].result;
const count = async (sql:string) => Number((await pool.query(sql,[org])).rows[0].n);
const audit = "select count(*) n from audit_logs where organization_id=$1 and action='member.role_changed'";

async function verify() {
  await pool.query('insert into organizations(id,name,slug) values ($1,$3,$3),($2,$4,$4)',[org,other,'test-'+org,'test-'+other]);
  for (const id of [a,b,admin,rep]) {
    await pool.query('insert into auth.users(id,email) values($1,$2)',[id,id+'@example.org']);
  }
  await pool.query(`insert into organization_members(organization_id,user_id,role) values
    ($1,$3,'Owner'),($1,$4,'Owner'),($1,$5,'Admin'),($1,$6,'Sales Representative'),($2,$6,'Owner')`,
    [org,other,a,b,admin,rep]);

  const exposed = await pool.query(`select oid::regprocedure from pg_proc where pronamespace='public'::regnamespace
    and prosecdef and prorettype<>'trigger'::regtype and
    (has_function_privilege('anon',oid,'execute') or has_function_privilege('authenticated',oid,'execute'))`);
  assert.deepEqual(exposed.rows,[]);
  for (const r of ['authenticated','anon']) {
    const browser = await pool.connect();
    try {
      await browser.query('set role '+r);
      for (const sql of ['select is_approval_valid_for_execution(null)', 'select change_member_role(null,null,null,null)',
        'select submit_public_lead(null)']) {
        await assert.rejects(browser.query(sql),{code:'42501'});
      }
    } finally { await browser.query('reset role'); browser.release(); }
  }
  assert.equal((await service.query('select is_approval_valid_for_execution(null) ok')).rows[0].ok,false);
  await assert.rejects(service.query('update organization_members set role=$1 where false',['Owner']),{code:'42501'});
  const writable=await pool.query(`select attname from pg_attribute
    where attrelid='public.organization_members'::regclass and attnum>0 and not attisdropped
    and has_column_privilege('service_role',attrelid,attnum,'UPDATE')`);
  assert.deepEqual(writable.rows,[{attname:'updated_at'}]);
  console.log('PASS browser RPC denials, definer inventory, service approval access and direct role update denial');

  assert.equal((await role(admin,a,'Admin')).error,'FORBIDDEN');
  assert.equal((await role(admin,rep,'Owner')).error,'FORBIDDEN');
  assert.equal((await role(a,rep,'Admin',other)).error,'FORBIDDEN');
  assert.equal((await role(rep,a,'Admin',other)).error,'NOT_FOUND');
  assert.equal((await role(a,rep,'invalid')).error,'INVALID_ROLE');
  assert.equal(await count(audit),0);
  console.log('PASS owner protections, invalid role and tenant boundaries');

  const results = await Promise.all([role(a,a,'Admin'),role(b,b,'Admin')]);
  assert.equal(results.filter(x=>x.error==='LAST_OWNER').length,1);
  assert.equal(results.filter(x=>x.role==='Admin').length,1);
  assert.equal(await count("select count(*) n from organization_members where organization_id=$1 and role='Owner'"),1);
  assert.equal(await count(audit),1);
  const owner = results[0].role==='Admin'?b:a;
  console.log('PASS simultaneous self-demotions retain one owner and one audit record');

  // Force pending calls to wait behind an uncommitted role change.
  for (const promote of [false,true]) {
    const holder=await service.connect(), waiter=await service.connect();
    let committed=false;
    try {
      const pid=(await waiter.query('select pg_backend_pid() pid')).rows[0].pid;
      await holder.query('begin');
      const first = promote ? [org,owner,rep,'Owner'] : [org,owner,admin,'Sales Representative'];
      assert.equal((await holder.query(change,first)).rows[0].result.role,first[3]);
      const pending=waiter.query(change,[org,promote ? (owner===a ? b : a) : admin,rep,'Admin']);
      let blocked=false;
      for (let i=0;i<100 && !blocked;i++) {
        blocked=(await pool.query('select cardinality(pg_blocking_pids($1))>0 blocked',[pid])).rows[0].blocked;
        if (!blocked) await new Promise(resolve=>setTimeout(resolve,10));
      }
      await holder.query('commit');
      committed=true;
      assert.equal((await pending).rows[0].result.error,'FORBIDDEN');
      assert.ok(blocked);
    } finally { if (!committed) await holder.query('rollback'); holder.release(); waiter.release(); }
  }
  assert.equal(await count(audit),3);
  assert.equal(await count("select count(*) n from audit_logs where organization_id=$1 and details->>'role'='Owner' and details->>'previousRole'='Sales Representative'"),1);
  console.log('PASS blocked requests recheck demoted actor and newly promoted target after commit');

  const submit=async (input:Record<string,string | undefined>)=>(await service.query(
    'select submit_public_lead($1) receipt',[{full_name:'Test',email:'example@example.org',company:'Example',...input}])).rows[0].receipt;
  const receipt=await submit({organization_slug:'unknown-'+org});
  for(const target of [{organization_id:org,organization_slug:'test-'+other},{organization_id:org,website:'trap'}]) {
    assert.equal(await submit(target),receipt);
  }
  const leads='select count(*) n from leads where organization_id=$1';
  assert.equal(await count(leads),0);
  assert.equal(await submit({organization_slug:'test-'+org}),receipt);
  assert.equal(await submit({organization_id:org}),receipt);
  assert.equal(await count(leads),1);
  console.log('PASS uniform intake receipt, discarded invalid destinations and tenant-scoped deduplication');
}

try { await verify(); }
finally {
  await service.end();
  await pool.query('delete from audit_logs where organization_id=$1',[org]);
  await pool.query('delete from organizations where id in ($1,$2)',[org,other]);
  await pool.query('delete from auth.users where id in ($1,$2,$3,$4)',[a,b,admin,rep]);
  await pool.end();
}
