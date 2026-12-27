#!/usr/bin/env node
/**
 * Phase 4 Real PostgreSQL verification — SECURITY & STATE-CONSISTENCY AUDIT.
 *
 * Applies migration 0006 (atomic locked RPCs transition_approval/edit_draft +
 * content-aware is_approval_valid_for_execution + pgcrypto) and verifies, against
 * real PostgreSQL:
 *   - 0005 columns / one-current-per-lead unique index / CHECK constraints
 *   - RPC approve/reject: atomic approval+message update, single history row (no
 *     duplicate), concurrent approve -> one OK + one invalid_state (row lock)
 *   - RPC stale: pending approval whose content changed under lock -> 'stale'
 *   - RPC edit_draft: pending edit ok + content_hash re-synced; approve after edit
 *     ok; edit after approve -> invalid_state
 *   - content-aware execution guard: consistent approved -> true; mismatched
 *     snapshot -> false; inconsistent (approved approval + pending message) -> false
 *   - qualification concurrency: concurrent upsert on one lead -> one row (no dup)
 *   - single source of truth (qualification does not touch leads.ai_score/status)
 *   - RLS isolation
 *
 * Real Supabase REST/PostgREST and live LLM provider are NOT exercised here
 * (service/route logic is covered by mocked HTTP tests); reported as unverified.
 *
 * Run: npm run test:phase4-db-verification  (tsx)
 */
import pg from 'pg';
import fs from 'fs';
import { randomUUID } from 'crypto';
const { Pool } = pg;

const ORG_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORG_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const U_OWNER_A = '11111111-1111-4111-8111-111111111111';
const U_ADMIN_A = '22222222-2222-4222-8222-222222222222';
const U_SALES_A = '33333333-3333-4333-8333-333333333333';
const U_OWNER_B = '44444444-4444-4444-8444-444444444444';
const U_NON_MEMBER = '99999999-9999-4999-8999-999999999999';
const L1 = 'aaaaaaaa-0001-4000-8000-000000000001';
const L2 = 'aaaaaaaa-0002-4000-8000-000000000002';
const L3 = 'bbbbbbbb-0003-4000-8000-000000000003';
const L4 = 'aaaaaaaa-0004-4000-8000-000000000004';
const L5 = 'aaaaaaaa-0005-4000-8000-000000000005'; // rpc approve/concurrency
const L6 = 'aaaaaaaa-0006-4000-8000-000000000006'; // qualification concurrency
const L7 = 'aaaaaaaa-0007-4000-8000-000000000007'; // stale
const L8 = 'aaaaaaaa-0008-4000-8000-000000000008'; // edit flow
const L9 = 'aaaaaaaa-0009-4000-8000-000000000009'; // guard mismatched
const L10 = 'aaaaaaaa-0010-4000-8000-000000000010'; // guard inconsistent
const M1 = 'aaaaaaaa-00a1-4000-8000-0000000000a1';
const M2 = 'aaaaaaaa-00a2-4000-8000-0000000000a2';
const A1 = 'aaaaaaaa-00b1-4000-8000-0000000000b1'; // approved (consistent) for M1
const A2 = 'aaaaaaaa-00b2-4000-8000-0000000000b2'; // pending for M2
const now = new Date().toISOString();

// This historical suite re-applies migration 0006. Never allow it to restore the old approval RPC on a newer schema.
if(process.env.PGHOST!=='127.0.0.1'||process.env.PGDATABASE!=='leadflow_phase4_test') throw new Error('Use a disposable local leadflow_phase4_test database');
const pool = new Pool();
let pass = 0, fail = 0;
const failures: string[] = [];
const check = (name: string, cond: boolean, detail?: any) => {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; failures.push(name); console.log(`  ❌ ${name}${detail ? ' :: ' + JSON.stringify(detail).slice(0, 300) : ''}`); }
};

// sha256(subject ?? '') || '\n' || body  as hex — identical to the Node hashContent / rpc
async function cHash(c: pg.PoolClient, subject: string | null, body: string) {
  const r = await c.query(
    `select encode(digest(coalesce($1,'') || E'\n' || $2, 'sha256'), 'hex') h`,
    [subject, body],
  );
  return r.rows[0].h as string;
}
// transition_approval(p_approval_id, p_org_id, p_reviewer, p_new_status, p_notes)
async function rpcTransition(c: pg.PoolClient, aid: string, reviewer: string, status: 'approved'|'rejected', notes: string | null = null) {
  const r = await c.query(`select transition_approval('${aid}'::uuid,'${ORG_A}'::uuid,'${reviewer}'::uuid,'${status}',${notes ? `'${notes}'` : 'null'}) r`);
  return r.rows[0].r as any;
}
// edit_draft(p_approval_id, p_org_id, p_reviewer, p_subject, p_body)
async function rpcEdit(c: pg.PoolClient, aid: string, reviewer: string, subject: string | null, body: string | null) {
  const r = await c.query(`select edit_draft('${aid}'::uuid,'${ORG_A}'::uuid,'${reviewer}'::uuid,${subject ? `'${subject}'` : 'null'},${body ? `'${body}'` : 'null'}) r`);
  return r.rows[0].r as any;
}
// create a pending message + pending approval with the correct content hash
async function makeDraft(c: pg.PoolClient, leadId: string, subject: string | null, body: string, createdBy: string) {
  const mid = randomUUID();
  const aid = randomUUID();
  await c.query(`insert into leads(id,organization_id,full_name,email,company,lead_source,priority,status,is_archived) values ('${leadId}','${ORG_A}','L','l@x','C','Manual','Normal','New',false) on conflict do nothing`);
  await c.query(`insert into follow_up_messages(id,organization_id,lead_id,message_type,subject,body,status,generated_by_ai,created_by) values ('${mid}','${ORG_A}','${leadId}','Follow-up',${subject ? `'${subject}'` : 'null'},'${body}','pending',true,'${createdBy}')`);
  const h = await cHash(c, subject, body);
  await c.query(`insert into approval_queue(id,organization_id,lead_id,message_id,status,content_hash) values ('${aid}','${ORG_A}','${leadId}','${mid}','pending','${h}')`);
  return { mid, aid, h };
}

async function main() {
  const c = await pool.connect();
  const c2 = new Pool();
  const c2client = await c2.connect();
  console.log('Connected to ai_leadflow — Phase 4 SECURITY/STATE-CONSISTENCY verification');
  try {
    if ((await c.query("select to_regprocedure('transition_review_internal(uuid,uuid,uuid,text,text)') as hardened")).rows[0].hardened)
      throw new Error('Use only a disposable pre-0010 schema for historical migration tests');
    // apply 0006 (idempotent) so the RPCs + content-aware guard exist
    const mig = fs.readFileSync('../../supabase/migrations/0006_phase4_atomicity.sql', 'utf8');
    await c.query(mig);
    console.log('applied migration 0006');

    await c.query(`grant usage on schema auth to authenticated`);
    await c.query(`grant execute on function auth.uid() to authenticated`);
    await c.query(`grant select, insert, update, delete on leads, lead_notes, lead_activities, lead_qualifications, organizations, organization_members, approval_queue, approval_history, follow_up_messages to authenticated`);

    await cleanup(c);

    // ---- seed auth/users/orgs/members/leads ----
    for (const u of [U_OWNER_A, U_ADMIN_A, U_SALES_A, U_OWNER_B, U_NON_MEMBER]) {
      await c.query(`insert into auth.users(id,email) values ('${u}','${u}@example.com') on conflict do nothing`);
    }
    await c.query(`insert into organizations(id,name,slug) values ('${ORG_A}','Org A','org-a-p4') on conflict do nothing`);
    await c.query(`insert into organizations(id,name,slug) values ('${ORG_B}','Org B','org-b-p4') on conflict do nothing`);
    const members: [string,string,string][] = [
      [U_OWNER_A, ORG_A, 'Owner'], [U_ADMIN_A, ORG_A, 'Admin'], [U_SALES_A, ORG_A, 'Sales Representative'], [U_OWNER_B, ORG_B, 'Owner'],
    ];
    for (const [u,o,r] of members) await c.query(`insert into organization_members(organization_id,user_id,role) values ('${o}','${u}','${r}') on conflict do nothing`);
    await c.query(`insert into leads(id,organization_id,full_name,email,company,lead_source,assigned_to,status,priority,ai_score,ai_score_tier,is_archived) values
      ('${L1}','${ORG_A}','Alice Smith','alice@x.com','ACME','Manual Entry','${U_SALES_A}','New','Normal',null,null,false),
      ('${L2}','${ORG_A}','Bob Jones','bob@x.com','Beta','Manual Entry',null,'Qualified','High',80,'Hot',false),
      ('${L3}','${ORG_B}','Carol White','carol@x.com','Gamma','Website Form',null,'New','Normal',null,null,false),
      ('${L4}','${ORG_A}','Dave Brown','dave@x.com','Delta','Manual Entry',null,'New','Normal',null,null,true),
      ('${L5}','${ORG_A}','Eve Five','eve@x.com','E','Manual',null,'New','Normal',null,null,false),
      ('${L6}','${ORG_A}','Frank Six','f@x.com','F','Manual',null,'New','Normal',null,null,false),
      ('${L7}','${ORG_A}','Grace Seven','g@x.com','G','Manual',null,'New','Normal',null,null,false),
      ('${L8}','${ORG_A}','Heidi Eight','h@x.com','H','Manual',null,'New','Normal',null,null,false),
      ('${L9}','${ORG_A}','Ivy Nine','i@x.com','I','Manual',null,'New','Normal',null,null,false),
      ('${L10}','${ORG_A}','Jen Ten','j@x.com','J','Manual',null,'New','Normal',null,null,false)`);
    // base messages/approvals with REAL content hashes
    await c.query(`insert into follow_up_messages(id,organization_id,lead_id,message_type,subject,body,status,generated_by_ai,created_by) values
      ('${M1}','${ORG_A}','${L2}','Initial response','Subj','Body one','approved',true,'${U_OWNER_A}'),
      ('${M2}','${ORG_A}','${L1}','Follow-up','Subj2','Body two','pending',true,'${U_OWNER_A}')`);
    const h1 = await cHash(c, 'Subj', 'Body one');
    const h2 = await cHash(c, 'Subj2', 'Body two');
    await c.query(`insert into approval_queue(id,organization_id,lead_id,message_id,status,reviewed_by,reviewed_at,review_notes,content_hash) values
      ('${A1}','${ORG_A}','${L2}','${M1}','approved','${U_ADMIN_A}','${now}','approved for phase5','${h1}'),
      ('${A2}','${ORG_A}','${L1}','${M2}','pending',null,null,null,'${h2}')`);
    await c.query(`insert into approval_history(id,organization_id,approval_id,lead_id,message_id,old_status,new_status,changed_by,change_notes) values
      ('aaaaaaaa-00c1-4000-8000-0000000000c1','${ORG_A}','${A1}','${L2}','${M1}','pending','approved','${U_ADMIN_A}','looks good')`);

    const asUser = async (sub: string, fn: () => Promise<any>) => {
      await c.query('begin');
      await c.query('set local role authenticated');
      await c.query(`set local request.jwt.claims = '${JSON.stringify({ sub })}'`);
      try { return await fn(); } finally { await c.query('rollback'); }
    };

    console.log('\n== 0005/0006 columns, unique index, functions ==');
    const cols = async (tbl: string, names: string[]) => {
      const r = await c.query(`select column_name from information_schema.columns where table_schema='public' and table_name=$1 and column_name = any($2::text[])`, [tbl, names]);
      return new Set(r.rows.map((x: any) => x.column_name));
    };
    const lqCols = await cols('lead_qualifications', ['provider','model','input_fingerprint']);
    check('lead_qualifications.provider/model/input_fingerprint exist', ['provider','model','input_fingerprint'].every((x) => lqCols.has(x)));
    check('approval_queue.content_hash exists', (await cols('approval_queue', ['content_hash'])).has('content_hash'));
    const fmCols = await cols('follow_up_messages', ['edited_by','edited_at']);
    check('follow_up_messages.edited_by/edited_at exist', ['edited_by','edited_at'].every((x) => fmCols.has(x)));
    check('unique index lead_qualifications_lead_id_unique exists', (await c.query(`select 1 from pg_indexes where schemaname='public' and tablename='lead_qualifications' and indexname='lead_qualifications_lead_id_unique'`)).rowCount === 1);
    check('RPCs transition_approval/edit_draft exist', (await c.query(`select proname from pg_proc where proname in ('transition_approval','edit_draft')`)).rowCount === 2);
    check('pgcrypto available (digest)', (await c.query(`select encode(digest('x','sha256'),'hex') h`)).rows[0].h.length === 64);

    console.log('\n== one-current-per-lead (unique) ==');
    const insQ = async (leadId: string, score: number, tier: string) => c.query(`insert into lead_qualifications(lead_id,organization_id,ai_score,ai_score_tier,customer_intent,qualification_summary,status,provider,model,input_fingerprint,analyzed_at) values ('${leadId}','${ORG_A}',${score},'${tier}','i','s','completed','p','m','fp-${score}-${Math.random()}','${now}')`);
    await insQ(L1, 10, 'Cold');
    let dupErr: any = null;
    try { await insQ(L1, 20, 'Warm'); } catch (e: any) { dupErr = e; }
    check('second qualification for same lead violates unique (23505)', dupErr?.code === '23505', dupErr?.code);
    check('exactly one qualification row for L1', (await c.query(`select count(*)::int n from lead_qualifications where lead_id='${L1}'`)).rows[0].n === 1);

    console.log('\n== CHECK constraints ==');
    const badInsert = async (sql: string) => { try { await c.query(sql); return false; } catch { return true; } };
    check('rejects ai_score 101', await badInsert(`insert into lead_qualifications(lead_id,organization_id,ai_score,ai_score_tier,customer_intent,qualification_summary,status) values ('${L3}','${ORG_B}',101,'Hot','i','s','completed')`));
    check('rejects invalid tier Freezing', await badInsert(`insert into lead_qualifications(lead_id,organization_id,ai_score,ai_score_tier,customer_intent,qualification_summary,status) values ('${L3}','${ORG_B}',50,'Freezing','i','s','completed')`));
    check('rejects invalid qualification status', await badInsert(`insert into lead_qualifications(lead_id,organization_id,ai_score,ai_score_tier,customer_intent,qualification_summary,status) values ('${L3}','${ORG_B}',50,'Warm','i','s','bogus')`));
    check('rejects invalid approval status', await badInsert(`insert into approval_queue(organization_id,lead_id,message_id,status) values ('${ORG_A}','${L1}','${M2}','bogus')`));
    check('rejects invalid message status', await badInsert(`insert into follow_up_messages(organization_id,lead_id,message_type,body,status) values ('${ORG_A}','${L1}','Follow-up','b','bogus')`));
    check('rejects invalid message_type', await badInsert(`insert into follow_up_messages(organization_id,lead_id,message_type,body,status) values ('${ORG_A}','${L1}','Bogus Type','b','pending')`));

    console.log('\n== RPC approve: atomic approval+message, single history (no duplicate) ==');
    {
      const { mid, aid } = await makeDraft(c, L5, 'Subj5', 'Hello five', U_OWNER_A);
      const r = await rpcTransition(c, aid, U_ADMIN_A, 'approved', 'looks good');
      check('rpc approve pending->approved ok', r.ok === true, r);
      check('rpc approve syncs message to approved', (await c.query(`select status from follow_up_messages where id='${mid}'`)).rows[0].status === 'approved');
      check('rpc approve sets approval approved + reviewer', (await c.query(`select status,reviewed_by from approval_queue where id='${aid}'`)).rows[0]?.status === 'approved' && (await c.query(`select reviewed_by from approval_queue where id='${aid}'`)).rows[0].reviewed_by === U_ADMIN_A);
      const histN = (await c.query(`select count(*)::int n from approval_history where approval_id='${aid}'`)).rows[0].n;
      check('rpc approve writes EXACTLY ONE history row (no duplicate)', histN === 1, histN);
    }

    console.log('\n== RPC approve: concurrent -> one OK + one invalid_state (row lock) ==');
    {
      const { aid } = await makeDraft(c, L6, 'Subj6', 'Hello six', U_OWNER_A);
      const p1 = rpcTransition(c, aid, U_ADMIN_A, 'approved').then(r => r);
      const p2 = rpcTransition(c2client, aid, U_ADMIN_A, 'approved').then(r => r);
      const [r1, r2] = await Promise.all([p1, p2]);
      const results = [r1, r2].map((r: any) => (r.ok ? 'OK' : r.error));
      check('concurrent approve: one OK + one invalid_state', results.sort().join(',') === 'INVALID_STATE,OK' || (results.includes('OK') && results.includes('invalid_state')), results);
      check('concurrent approve: still exactly one history row', (await c.query(`select count(*)::int n from approval_history where approval_id='${aid}'`)).rows[0].n === 1);
    }

    console.log('\n== RPC edit_draft: edit pending ok + re-sync hash; approve after edit ok; edit after approve invalid_state ==');
    {
      const { mid, aid } = await makeDraft(c, L7, 'Subj7', 'original seven', U_OWNER_A);
      const e = await rpcEdit(c, aid, U_ADMIN_A, null, 'edited seven body');
      check('rpc edit pending ok', e.ok === true, e);
      check('rpc edit updates message body', (await c.query(`select body from follow_up_messages where id='${mid}'`)).rows[0].body === 'edited seven body');
      check('rpc edit re-syncs content_hash to new content', (await c.query(`select content_hash from approval_queue where id='${aid}'`)).rows[0].content_hash === (await cHash(c, 'Subj7', 'edited seven body')));
      const a = await rpcTransition(c, aid, U_ADMIN_A, 'approved');
      check('rpc approve after edit ok (new hash matches)', a.ok === true, a);
      const e2 = await rpcEdit(c, aid, U_ADMIN_A, null, 'too late');
      check('rpc edit after approve -> invalid_state', e2.ok === false && e2.error === 'invalid_state', e2);
    }

    console.log('\n== RPC stale: content changed after review under lock -> stale ==');
    {
      const { mid, aid } = await makeDraft(c, L7, 'Subj8', 'original eight', U_OWNER_A);
      // change content while approval is PENDING (allowed; not yet approved) without re-syncing hash
      await c.query(`update follow_up_messages set body='tampered eight' where id='${mid}'`);
      const r = await rpcTransition(c, aid, U_ADMIN_A, 'approved');
      check('rpc approve on stale content -> stale (409 equivalent)', r.ok === false && r.error === 'stale', r);
    }

    console.log('\n== RPC authz: Sales Rep cannot approve; can reject; non-member forbidden ==');
    {
      const { aid } = await makeDraft(c, L8, 'Subj9', 'hello nine', U_OWNER_A);
      const srApprove = await rpcTransition(c, aid, U_SALES_A, 'approved');
      check('rpc Sales Rep approve -> forbidden', srApprove.ok === false && srApprove.error === 'forbidden', srApprove);
      const srReject = await rpcTransition(c, aid, U_SALES_A, 'rejected', 'no');
      check('rpc Sales Rep reject -> ok (any member)', srReject.ok === true, srReject);
      const nmApprove = await rpcTransition(c, aid, U_NON_MEMBER, 'approved');
      check('rpc non-member approve -> forbidden/not_found', nmApprove.ok === false, nmApprove);
    }

    console.log('\n== content-aware execution guard ==');
    {
      check('guard(A1 consistent approved+approved+correct hash) === true', (await c.query(`select is_approval_valid_for_execution('${A1}'::uuid) v`)).rows[0].v === true);
      check('guard(A2 pending) === false', (await c.query(`select is_approval_valid_for_execution('${A2}'::uuid) v`)).rows[0].v === false);
      // mismatched snapshot: approved approval with wrong content_hash
      const bad = await makeDraft(c, L9, 'Subj10', 'original ten', U_OWNER_A);
      await c.query(`update approval_queue set status='approved', reviewed_by='${U_ADMIN_A}', reviewed_at=now(), content_hash='${await cHash(c,'WRONG','x')}' where id='${bad.aid}'`);
      await c.query(`update follow_up_messages set status='approved' where id='${bad.mid}'`);
      check('guard(mismatched snapshot, approved) === false', (await c.query(`select is_approval_valid_for_execution('${bad.aid}'::uuid) v`)).rows[0].v === false);
      // inconsistent: approved approval + still-pending message
      const inc = await makeDraft(c, L10, 'Subj11', 'original eleven', U_OWNER_A);
      await c.query(`update approval_queue set status='approved', reviewed_by='${U_ADMIN_A}', reviewed_at=now() where id='${inc.aid}'`);
      // leave message pending
      check('guard(approved approval + pending message) === false (not execution-eligible)', (await c.query(`select is_approval_valid_for_execution('${inc.aid}'::uuid) v`)).rows[0].v === false);
    }

    console.log('\n== qualification concurrency: concurrent upsert -> one row ==');
    {
      const q1 = c.query(`insert into lead_qualifications(lead_id,organization_id,ai_score,ai_score_tier,customer_intent,qualification_summary,status,provider,model,input_fingerprint,analyzed_at) values ('${L6}','${ORG_A}',50,'Warm','i','s','completed','p','m','fp-a','${now}') on conflict (lead_id) do update set ai_score=excluded.ai_score`);
      const q2 = c2.query(`insert into lead_qualifications(lead_id,organization_id,ai_score,ai_score_tier,customer_intent,qualification_summary,status,provider,model,input_fingerprint,analyzed_at) values ('${L6}','${ORG_A}',90,'Hot','i','s','completed','p','m','fp-b','${now}') on conflict (lead_id) do update set ai_score=excluded.ai_score`);
      await Promise.all([q1, q2]);
      check('concurrent qualification upsert -> exactly one row for L6', (await c.query(`select count(*)::int n from lead_qualifications where lead_id='${L6}'`)).rows[0].n === 1);
    }

    console.log('\n== single source of truth (qualification does not touch leads.ai_score/status) ==');
    {
      const l1 = await c.query(`select ai_score, ai_score_tier, status from leads where id='${L1}'`);
      check('qualifying L1 did not modify leads.ai_score/tier/status (still null/New)', l1.rows[0]?.ai_score === null && l1.rows[0]?.ai_score_tier === null && l1.rows[0]?.status === 'New', l1.rows[0]);
    }

    console.log('\n== RLS isolation (approval_queue / follow_up_messages) ==');
    {
      const nm = await asUser(U_NON_MEMBER, async () => c.query(`select count(*)::int n from approval_queue where organization_id='${ORG_A}'`));
      check('non-member cannot SELECT ORG_A approvals (RLS) -> 0', nm.rows[0].n === 0, nm.rows[0]);
      const ow = await asUser(U_OWNER_A, async () => c.query(`select count(*)::int n from approval_queue where organization_id='${ORG_A}'`));
      check('ORG_A owner can SELECT approvals (RLS) -> >0', ow.rows[0].n > 0, ow.rows[0]);
      const nu = await asUser(U_NON_MEMBER, async () => c.query(`update approval_queue set review_notes='hacked' where id='${A1}'`));
      check('non-member cannot UPDATE ORG_A approval (RLS) -> 0 rows', nu.rowCount === 0, nu.rowCount);
      const mu = await asUser(U_ADMIN_A, async () => c.query(`update approval_queue set review_notes='ok' where id='${A2}'`));
      check('ORG_A admin can UPDATE a pending approval (RLS) -> 1 row', mu.rowCount === 1, mu.rowCount);
    }

    await cleanup(c);
    console.log(`\n════════ RESULT: ${pass} passed, ${fail} failed ════════`);
    if (fail > 0) { console.log('Failures:'); failures.forEach((f) => console.log('  - ' + f)); process.exitCode = 1; }
  } catch (e: any) {
    console.error('SUITE ERROR:', e?.message ?? e);
    process.exitCode = 2;
  } finally {
    c.release(); c2client.release(); await c2.end(); await pool.end();
  }
}

async function cleanup(c: pg.PoolClient) {
  await c.query(`delete from approval_history where lead_id in ('${L1}','${L2}','${L3}','${L5}','${L6}','${L7}','${L8}','${L9}','${L10}')`).catch(() => {});
  await c.query(`delete from approval_queue where lead_id in ('${L1}','${L2}','${L3}','${L5}','${L6}','${L7}','${L8}','${L9}','${L10}')`).catch(() => {});
  await c.query(`delete from follow_up_messages where lead_id in ('${L1}','${L2}','${L3}','${L5}','${L6}','${L7}','${L8}','${L9}','${L10}')`).catch(() => {});
  await c.query(`delete from lead_qualifications where lead_id in ('${L1}','${L2}','${L3}','${L6}')`).catch(() => {});
  await c.query(`delete from lead_activities where lead_id in ('${L1}','${L2}','${L3}','${L5}','${L6}','${L7}','${L8}','${L9}','${L10}')`).catch(() => {});
  await c.query(`delete from leads where id in ('${L1}','${L2}','${L3}','${L4}','${L5}','${L6}','${L7}','${L8}','${L9}','${L10}')`).catch(() => {});
  await c.query(`delete from organization_members where organization_id in ('${ORG_A}','${ORG_B}')`).catch(() => {});
  await c.query(`delete from organizations where id in ('${ORG_A}','${ORG_B}')`).catch(() => {});
  await c.query(`delete from auth.users where id in ('${U_OWNER_A}','${U_ADMIN_A}','${U_SALES_A}','${U_OWNER_B}','${U_NON_MEMBER}')`).catch(() => {});
}

main();
