import pg from 'pg';
import { AnalyticsOverviewResponseSchema } from '@ai-leadflow/shared';
import { createHash } from 'crypto';
// Run only on a fresh disposable local database with all migrations applied.
const { Pool } = pg;
const ORG_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORG_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const U_OWNER = '11111111-1111-4111-8111-111111111111';
if (process.env.PGHOST !== '127.0.0.1' || process.env.PGDATABASE !== 'leadflow_queue_test') throw new Error('Disposable database required');
const pool = new Pool();
let pass = 0, fail = 0; const failures: string[] = [];
function check(name: string, cond: boolean, detail?: unknown) { if (cond) { pass++; console.log(`  \u2713 ${name}`); } else { fail++; failures.push(name); console.log(`  \u2717 ${name}`, detail ?? ''); } }
const contentHash = (s: string | null, b: string) => createHash('sha256').update(`${s ?? ''}\n${b}`).digest('hex');

async function main() {
  check('Browser roles cannot read projection or read/write qualification data', (await pool.query(`
    select bool_and(not has_table_privilege(r,'leads_with_qualification','select')
      and not has_table_privilege(r,'lead_qualifications','select,insert,update,delete,truncate'))
      as secure from unnest(array['authenticated','anon']) r`)).rows[0].secure);
  // --- security properties of the RPCs ---
  const fn = await pool.query(`select proname, prosecdef, proconfig from pg_proc where proname in ('apply_execution_result','analytics_overview')`);
  for (const r of fn.rows) console.log(`  fn ${r.proname}: security_definer=${r.prosecdef} search_path=${JSON.stringify(r.proconfig)}`);
  check('analytics_overview is SECURITY DEFINER', fn.rows.find((r: any) => r.proname === 'analytics_overview')?.prosecdef === true);
  check('analytics_overview pins search_path',
    JSON.stringify(fn.rows.find((r: any) => r.proname === 'analytics_overview')?.proconfig).includes('pg_temp'));
  const priv = async (who: string, fnName: string, sig: string) => (await pool.query(`select has_function_privilege('${who}', '${fnName}${sig}', 'execute') b`)).rows[0].b;
  check('analytics_overview: not executable by anon/authenticated/PUBLIC',
    (await priv('anon', 'analytics_overview', '(uuid,timestamptz,timestamptz)')) === false && (await priv('authenticated', 'analytics_overview', '(uuid,timestamptz,timestamptz)')) === false);
  check('analytics_overview: service_role has EXECUTE', (await priv('service_role', 'analytics_overview', '(uuid,timestamptz,timestamptz)')) === true);
  check('apply_execution_result is SECURITY DEFINER', fn.rows.find((r: any) => r.proname === 'apply_execution_result')?.prosecdef === true);
  check('apply_execution_result pins search_path (public, pg_temp)',
    JSON.stringify(fn.rows.find((r: any) => r.proname === 'apply_execution_result')?.proconfig).includes('pg_temp'));
  check('apply_execution_result: not executable by anon/authenticated/PUBLIC',
    (await priv('anon', 'apply_execution_result', '(uuid,text,text,jsonb,text,int)')) === false && (await priv('authenticated', 'apply_execution_result', '(uuid,text,text,jsonb,text,int)')) === false);
  check('retired callback disabled for service_role', (await priv('service_role', 'apply_execution_result', '(uuid,text,text,jsonb,text,int)')) === false);

  // --- seed analytics data for ORG_A and ORG_B ---
  const now = Date.now();
  const day = (d: number) => new Date(now - d * 86400000).toISOString();
  await pool.query(`insert into organizations(id,name,slug) values ('${ORG_A}','OA','oa'), ('${ORG_B}','OB','ob') on conflict do nothing`);
  await pool.query(`insert into auth.users(id,email) values ('${U_OWNER}','o@x') on conflict do nothing`);
  await pool.query(`insert into organization_members(organization_id,user_id,role) values ('${ORG_A}','${U_OWNER}','Admin'),('${ORG_B}','${U_OWNER}','Admin') on conflict do nothing`);
  const lead = async (id: string, org: string, status: string, tier: string, src: string, created: string, archived = false) =>
    await pool.query(`insert into leads(id,organization_id,full_name,email,company,lead_source,status,priority,ai_score_tier,is_archived,created_at) values ('${id}','${org}','L','l${id}@x','','${src}','${status}','Normal','${tier}',${archived},'${created}') on conflict do nothing`);
  // ORG_A in-range non-archived: L2,L3,L4,L5,L7 = 5 (New=2, legacy tiers ignored, Converted=2, rate .4)
  await lead('aaaaaaaa-0001-4000-8000-000000000001', ORG_A, 'New', 'Hot', 'Manual', day(30));        // out of range
  await lead('aaaaaaaa-0002-4000-8000-000000000002', ORG_A, 'New', 'Warm', 'Manual', day(2));
  await lead('aaaaaaaa-0003-4000-8000-000000000003', ORG_A, 'Converted', 'Hot', 'Referral', day(1));
  await lead('aaaaaaaa-0004-4000-8000-000000000004', ORG_A, 'Qualified', 'Cold', 'Paid', day(3));
  await lead('aaaaaaaa-0005-4000-8000-000000000005', ORG_A, 'New', 'Warm', 'Manual', day(4));
  await lead('aaaaaaaa-0006-4000-8000-000000000006', ORG_A, 'New', 'Hot', 'Manual', day(2), true); // archived
  await lead('aaaaaaaa-0007-4000-8000-000000000007', ORG_A, 'Converted', 'Warm', 'Paid', day(5));
  // ORG_B (must NOT leak into ORG_A): 2 leads
  await lead('bbbbbbbb-0001-4000-8000-000000000001', ORG_B, 'New', 'Hot', 'Manual', day(2));
  await lead('bbbbbbbb-0002-4000-8000-000000000002', ORG_B, 'Converted', 'Warm', 'Referral', day(1));
  // completed qualifications for daily qualified (ORG_A)
  await pool.query(`insert into lead_qualifications(id,organization_id,lead_id,ai_score,ai_score_tier,customer_intent,qualification_summary,status,analyzed_at) values
    ('aaaaaaaa-000a-4000-8000-00000000000a','${ORG_A}','aaaaaaaa-0002-4000-8000-000000000002',50,'Warm','interest','q','completed','${day(2)}'),
    ('aaaaaaaa-000b-4000-8000-00000000000b','${ORG_A}','aaaaaaaa-0004-4000-8000-000000000004',40,'Cold','interest','q','completed','${day(3)}')
    on conflict do nothing`);
  await pool.query('update lead_qualifications q set input_revision=l.qualification_revision from leads l where l.id=q.lead_id and q.organization_id=$1',[ORG_A]);
  // approvals for pending/executed snapshots (ORG_A): 1 pending, 1 executed
  await pool.query(`insert into follow_up_messages(id,organization_id,lead_id,message_type,body,status,created_by) values
    ('aaaaaaaa-00a1-4000-8000-0000000000a1','${ORG_A}','aaaaaaaa-0002-4000-8000-000000000002','Follow-up','x','approved','${U_OWNER}'),
    ('aaaaaaaa-00a2-4000-8000-0000000000a2','${ORG_A}','aaaaaaaa-0003-4000-8000-000000000003','Follow-up','y','executed','${U_OWNER}') on conflict do nothing`);
  await pool.query(`insert into approval_queue(id,organization_id,lead_id,message_id,status,reviewed_by,reviewed_at,content_hash) values
    ('aaaaaaaa-00b1-4000-8000-0000000000b1','${ORG_A}','aaaaaaaa-0002-4000-8000-000000000002','aaaaaaaa-00a1-4000-8000-0000000000a1','pending','${U_OWNER}',now(),'${contentHash(null,'x')}'),
    ('aaaaaaaa-00b2-4000-8000-0000000000b2','${ORG_A}','aaaaaaaa-0003-4000-8000-000000000003','aaaaaaaa-00a2-4000-8000-0000000000a2','executed','${U_OWNER}',now(),'${contentHash(null,'y')}')
    on conflict do nothing`);
  // ORG_B pending approval (must not leak into ORG_A)
  await pool.query(`insert into follow_up_messages(id,organization_id,lead_id,message_type,body,status,created_by) values
    ('bbbbbbbb-00a1-4000-8000-0000000000a1','${ORG_B}','bbbbbbbb-0001-4000-8000-000000000001','Follow-up','z','approved','${U_OWNER}') on conflict do nothing`);
  await pool.query(`insert into approval_queue(id,organization_id,lead_id,message_id,status,reviewed_by,reviewed_at,content_hash) values
    ('bbbbbbbb-00b1-4000-8000-0000000000b1','${ORG_B}','bbbbbbbb-0001-4000-8000-000000000001','bbbbbbbb-00a1-4000-8000-0000000000a1','pending','${U_OWNER}',now(),'${contentHash(null,'z')}') on conflict do nothing`);

  const from = new Date(now - 10 * 86400000).toISOString();
  const to = new Date(now).toISOString();
  const ov = async (org: string) => (await pool.query(`select analytics_overview('${org}'::uuid, '${from}'::timestamptz, '${to}'::timestamptz) r`)).rows[0].r;

  console.log('\n== ORG_A analytics overview (in-range, non-archived) ==');
  const a = await ov(ORG_A);
  check('ORG_A total_leads = 5 (excludes out-of-range L1 and archived L6)', a.kpis.total_leads === 5, a.kpis);
  check('ORG_A new_leads = 2', a.kpis.new_leads === 2, a.kpis);
  check('Analytics response matches shared contract', AnalyticsOverviewResponseSchema.safeParse(a).success);
  check('Lifecycle Qualified count independent of AI tier', a.kpis.qualified_leads === 1);
  check('ORG_A completed tiers only = 0/1/1', a.kpis.hot_leads === 0 && a.kpis.warm_leads === 1 && a.kpis.cold_leads === 1, a.kpis);
  check('ORG_A converted_leads = 2, conversion_rate = 0.4', a.kpis.converted_leads === 2 && a.kpis.conversion_rate === 0.4, a.kpis);
  check('ORG_A pending_approvals = 1 (snapshot)', a.kpis.pending_approvals === 1, a.kpis);
  check('ORG_A executed_followups = 1 (snapshot)', a.kpis.executed_followups === 1, a.kpis);
  check('ORG_A daily series covers every day in range with zero-filled days',
    Array.isArray(a.daily) && a.daily.length >= 9 && a.daily.every((d: any) => typeof d.inbound === 'number' && typeof d.qualified === 'number'), a.daily?.length);
  const q2 = a.daily.find((d: any) => d.date === new Date(day(2)).toISOString().slice(0, 10));
  check('ORG_A daily qualified = 1 on the day L2 was qualified', !!q2 && q2.qualified === 1, q2);
  check('ORG_A sources include Manual (2) / Paid (2) / Referral (1)',
    (a.sources.find((s: any) => s.source === 'Manual')?.count === 2) && (a.sources.find((s: any) => s.source === 'Paid')?.count === 2) && (a.sources.find((s: any) => s.source === 'Referral')?.count === 1), a.sources);
  check('ORG_A pipeline includes Converted (2) / New (2) / Qualified (1)',
    (a.pipeline.find((p: any) => p.status === 'Converted')?.count === 2) && (a.pipeline.find((p: any) => p.status === 'New')?.count === 2) && (a.pipeline.find((p: any) => p.status === 'Qualified')?.count === 1), a.pipeline);

  console.log('\n== tenant isolation: ORG_B data NOT in ORG_A overview ==');
  check('ORG_B leads do not inflate ORG_A total (5, not 7)', a.kpis.total_leads === 5);
  check('ORG_B pending approval does not inflate ORG_A pending (1, not 2)', a.kpis.pending_approvals === 1);
  const b = await ov(ORG_B);
  check('ORG_B own overview: total_leads = 2', b.kpis.total_leads === 2, b.kpis);
  check('ORG_B isolated from ORG_A (converted=1, pending=1, no ORG_A leads)', b.kpis.total_leads === 2 && b.kpis.converted_leads === 1 && b.kpis.pending_approvals === 1, b.kpis);

  console.log('\n== date-range filtering: a narrow internal range ==');
  const narrow = await pool.query(`select analytics_overview('${ORG_A}'::uuid, '${day(4.5)}'::timestamptz, '${day(2.5)}'::timestamptz) r`);
  const n = narrow.rows[0].r;
  check('narrow internal range [4.5d,2.5d] total_leads = 2 (L4 cold day3, L5 new/warm day4)', n.kpis.total_leads === 2, n.kpis);
  check('narrow range isolates L4+L5 (cold=1, new=1, warm=0, converted=0, hot=0)',
    n.kpis.cold_leads === 1 && n.kpis.new_leads === 1 && n.kpis.warm_leads === 0 && n.kpis.converted_leads === 0 && n.kpis.hot_leads === 0, n.kpis);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE service_role');
    const leadId = 'aaaaaaaa-0002-4000-8000-000000000002';
    const projected = async () => (await client.query(
      'select status,ai_score,ai_score_tier from leads_with_qualification where organization_id=$1 and id=$2',
      [ORG_A,leadId])).rows[0];
    check('Service role sees canonical score', (await projected()).ai_score === 50);
    const ticket = (await client.query('select claim_qualification($1,$2,$3,qualification_revision,true) t from leads where id=$2',[ORG_A,leadId,U_OWNER])).rows[0].t;
    await client.query('select finish_qualification($1,$2,$3,$4,$5)',[ORG_A,leadId,U_OWNER,ticket,
      {ai_score:98,customer_intent:'interest',qualification_summary:'q',score_breakdown:{intent:98}}]);
    const updated = await projected();
    check('Requalification changes projection without changing lifecycle', updated.ai_score === 98 && updated.ai_score_tier==='Hot' && updated.status==='New');
    const top = await client.query(`select id from leads_with_qualification where organization_id=$1 and ai_score_tier='Hot'
      order by ai_score desc nulls last limit 1`,[ORG_A]);
    check('Filter and order before pagination',top.rows[0]?.id===leadId);
    const kpi = async () => (await client.query('select analytics_overview($1,$2,$3) r',[ORG_A,from,to])).rows[0].r.kpis;
    check('Dashboard sees same requalification', (await kpi()).hot_leads===1 && (await kpi()).warm_leads===0);
    await client.query('RESET ROLE');
    await client.query("update lead_qualifications set status='failed' where lead_id=$1",[leadId]);
    check('Failed qualification cannot expose legacy score', (await projected()).ai_score===null && (await kpi()).hot_leads===0);
    let denied=false;
    try {
      await client.query('update lead_qualifications set organization_id=$1 where lead_id=$2',[ORG_B,leadId]);
    } catch(err) { denied = (err as {code?:string}).code==='23503'; }
    check('Composite FK blocks mismatched tenant for privileged writes',denied);
  } finally {
    await client.query('ROLLBACK');
    client.release();
  }
  // Backend isolation, concurrent intake and qualification publication on real connections.
  for (const role of ['anon','authenticated']) {
    const browser = await pool.connect();
    try {
      await browser.query('SET ROLE '+role);
      for (const statement of [
        'select * from lead_qualifications limit 0',
        'select * from leads_with_qualification limit 0',
        "update organization_members set role='Owner' where false",
        'select analytics_overview(null,null,null)',
      ]) {
        let blocked = false;
        try { await browser.query(statement); }
        catch (error) { blocked = (error as {code?:string}).code === '42501'; }
        check(role+' denied '+statement, blocked);
      }
    } finally {
      await browser.query('RESET ROLE');
      browser.release();
    }
  }
  const secure = await pool.query(`
    select bool_and(not has_table_privilege(r,t,'select,insert,update,delete,truncate,references,trigger')) ok
    from unnest(array['anon','authenticated']) r cross join unnest(array['leads','organizations',
    'organization_members','lead_qualifications','qualification_claims','leads_with_qualification',
    'lead_activities','lead_notes','approval_queue','follow_up_messages','automation_executions']) t`);
  check('No inherited tenant table access for browser roles',secure.rows[0].ok);
  check('Browser roles cannot invoke privileged RPCs',(await pool.query(`
    select bool_and(not has_function_privilege(r,p.oid,'execute')) ok
    from unnest(array['anon','authenticated']) r cross join pg_proc p
    where proname in ('claim_qualification','finish_qualification','accept_public_lead','analytics_overview')`)).rows[0].ok);
  check('Service cannot bypass publication RPC', (await pool.query(
    "select not has_table_privilege('service_role','lead_qualifications','insert,update,delete,truncate') ok")).rows[0].ok);
  check('Unbounded range rejected in SQL',(await pool.query(
    "select analytics_overview($1,'2020-01-01','2025-01-01')->>'error' bad",[ORG_A])).rows[0].bad==='invalid_range');
  const publicLead = {email:'Public@example.org',full_name:'Public',company:'Company'};
  const accept = (org:string,email:string) => pool.query('select accept_public_lead($1,$2)',[org,{...publicLead,email}]);
  await Promise.all(Array.from({length:8},(_,i)=>accept(ORG_A,i%2?'public@example.org':' Public@example.org ')));
  const lookup = async (org:string) => (await pool.query("select id,qualification_revision from leads where organization_id=$1 and email='public@example.org'",[org])).rows;
  const first = await lookup(ORG_A);
  check('Concurrent intake creates one normalized lead',first.length===1);
  const id = first[0].id;
  check('Intake records one activity',(await pool.query('select id from lead_activities where lead_id=$1',[id])).rowCount===1);
  await accept(ORG_B,publicLead.email);
  check('Same address in other tenant remains independent',(await lookup(ORG_B)).length===1);
  await pool.query("update leads set created_at=now()-interval '25 hours' where id=$1",[id]);
  await accept(ORG_A,publicLead.email);
  check('Intake accepts another enquiry after 24h',(await lookup(ORG_A)).length===2);
  const revision = async () => (await pool.query('select qualification_revision r from leads where id=$1',[id])).rows[0].r;
  const claim = async (rev:string,actor=U_OWNER) => (await pool.query(
    'select claim_qualification($1,$2,$3,$4,true) ticket',[ORG_A,id,actor,rev])).rows[0].ticket;
  const finish = async (ticket:string,score:number) => (await pool.query(
    'select finish_qualification($1,$2,$3,$4,$5) saved',[ORG_A,id,U_OWNER,ticket,
      {ai_score:score,customer_intent:'test',qualification_summary:'Current',score_breakdown:{intent:score}}])).rows[0].saved;
  const score = async () => (await pool.query('select ai_score from leads_with_qualification where id=$1',[id])).rows[0].ai_score;
  const rev = await revision();
  check('Nonmember cannot claim',await claim(rev,ORG_B)===null);
  const tickets = (await Promise.all([claim(rev),claim(rev),claim(rev)])).filter(Boolean);
  check('Concurrent requests receive one claim',tickets.length===1);
  await finish(tickets[0],85);
  check('Used ticket cannot publish again',await finish(tickets[0],10)===null);
  await pool.query("update leads set priority='High' where id=$1",[id]);
  check('Unrelated edit preserves current result',await revision()===rev && await score()===85);
  const old = await claim(rev);
  await pool.query("update leads set company='Corrected' where id=$1",[id]);
  check('Scoring edit invalidates projection and old claim',await score()===null && await claim(rev)===null);
  const current = await claim(await revision());
  await finish(current,51);
  check('Slow older result cannot overwrite newer score',await finish(old,99)===null && await score()===51);
  const expired = await claim(await revision());
  await pool.query("update qualification_claims set expires_at=now()-interval '1 minute' where lead_id=$1",[id]);
  const next = await claim(await revision());
  check('Expired lease is recoverable and fenced',!!next && await finish(expired,22)===null && await score()===51);
  await finish(next,90);
  await pool.query('update lead_qualifications set input_revision=null where lead_id=$1',[id]);
  check('Unverified historical score excluded',await score()===null);
  // --- cleanup ---
  await pool.query(`delete from automation_executions where organization_id in ('${ORG_A}','${ORG_B}')`).catch(() => {});
  await pool.query(`delete from lead_qualifications where organization_id in ('${ORG_A}','${ORG_B}')`).catch(() => {});
  await pool.query(`delete from approval_queue where organization_id in ('${ORG_A}','${ORG_B}')`).catch(() => {});
  await pool.query(`delete from follow_up_messages where organization_id in ('${ORG_A}','${ORG_B}')`).catch(() => {});
  await pool.query(`delete from automation_workflows where organization_id in ('${ORG_A}','${ORG_B}')`).catch(() => {});
  await pool.query(`delete from leads where organization_id in ('${ORG_A}','${ORG_B}')`).catch(() => {});
  await pool.query(`delete from organization_members where organization_id in ('${ORG_A}','${ORG_B}')`).catch(() => {});
  await pool.query(`delete from organizations where id in ('${ORG_A}','${ORG_B}')`).catch(() => {});
  await pool.query(`delete from auth.users where id='${U_OWNER}'`).catch(() => {});

  console.log(`\n\u2550\u2550\u2550 ANALYTICS DB RESULT: ${pass} passed, ${fail} failed \u2550\u2550\u2550`);
  if (fail > 0) { failures.forEach((f) => console.log('  - ' + f)); process.exitCode = 1; }
}
main().catch((e) => { console.error('SUITE ERROR:', e?.message ?? e); process.exitCode = 2; }).finally(() => pool.end());
