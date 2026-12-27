#!/usr/bin/env node
/**
 * Phase 3 Real PostgreSQL verification (leads).
 *
 * Uses `pg` directly against the local PostgreSQL (ai_leadflow) to verify the
 * database layer that the leads API depends on:
 *   - schema constraints (status / priority / ai_score_tier CHECKs, required
 *     columns, FKs to organizations / auth.users)
 *   - RLS enforcement for the `authenticated` role (org isolation, role matrix:
 *     Owner/Admin vs Sales-Rep-assigned vs non-member) using the SAME approach
 *     as Phase 2: a transaction with SET LOCAL role authenticated + request.jwt.claims
 *   - filter / pagination / sort semantics (the SQL the service relies on)
 *   - activity/notes org-scoping + admin/owner note rules
 *   - public-intake dedupe query semantics (org+email within 24h)
 *
 * NOTE: the local `authenticated` role does not ship Supabase's default grants,
 * so the setup grants schema-auth usage + auth.uid() execute + table DML to it
 * (mimicking Supabase) so RLS can be evaluated. This is test-environment setup,
 * not a schema/migration change. Real Supabase REST/PostgREST integration is not
 * available locally (Phase 2 limitation) and is reported as unverified.
 *
 * Run: npm run test:leads-db-verification  (tsx)
 */
import pg from 'pg';

const { Pool } = pg;

const ORG_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORG_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const U_OWNER_A = '11111111-1111-4111-8111-111111111111';
const U_ADMIN_A = '22222222-2222-4222-8222-222222222222';
const U_SALES_A = '33333333-3333-4333-8333-333333333333';
const U_OWNER_B = '44444444-4444-4444-8444-444444444444';
const U_NON_MEMBER = '99999999-9999-4999-8999-999999999999';
const L1 = 'aaaaaaaa-0001-4000-8000-000000000001'; // orgA, assigned salesA
const L2 = 'aaaaaaaa-0002-4000-8000-000000000002'; // orgA, unassigned, Qualified/Hot
const L3 = 'bbbbbbbb-0003-4000-8000-000000000003'; // orgB, unassigned
const L4 = 'aaaaaaaa-0004-4000-8000-000000000004'; // orgA, archived

const pool = new Pool({ host: '127.0.0.1', port: 5432, user: 'postgres', password: process.env.PGPASSWORD, database: 'ai_leadflow', max: 5 });

let pass = 0, fail = 0;
const failures: string[] = [];
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) { pass++; console.log(`  ✅ PASS | ${name}${extra !== undefined ? ` | ${JSON.stringify(extra)}` : ''}`); }
  else { fail++; failures.push(name); console.log(`  ❌ FAIL | ${name}${extra !== undefined ? ` | ${JSON.stringify(extra)}` : ''}`); }
}
const section = (t: string) => console.log(`\n═══ ${t} ═══`);

async function main() {
  const c = await pool.connect();
  console.log('Connected to ai_leadflow');
  try {
    // ---- Setup: Supabase-equivalent grants for the authenticated role ----
    await c.query(`grant usage on schema auth to authenticated`);
    await c.query(`grant execute on function auth.uid() to authenticated`);
    await c.query(`grant select, insert, update, delete on leads, lead_notes, lead_activities, lead_qualifications, organizations, organization_members to authenticated`);

    await cleanup(c);

    // ---- Seed: auth.users (FK targets for assigned_to / organization_members) ----
    for (const u of [U_OWNER_A, U_ADMIN_A, U_SALES_A, U_OWNER_B, U_NON_MEMBER]) {
      await c.query(`insert into auth.users(id, email) values ('${u}', '${u}@example.com') on conflict (id) do nothing`);
    }
    await c.query(`insert into organizations(id, name, slug) values ('${ORG_A}','Org A','org-a-probe') on conflict do nothing`);
    await c.query(`insert into organizations(id, name, slug) values ('${ORG_B}','Org B','org-b-probe') on conflict do nothing`);
    const members: [string, string, string][] = [
      [U_OWNER_A, ORG_A, 'Owner'], [U_ADMIN_A, ORG_A, 'Admin'], [U_SALES_A, ORG_A, 'Sales Representative'], [U_OWNER_B, ORG_B, 'Owner'],
    ];
    for (const [u, o, r] of members) await c.query(`insert into organization_members(organization_id, user_id, role) values ('${o}','${u}','${r}') on conflict do nothing`);
    await c.query(`insert into leads(id, organization_id, full_name, email, company, lead_source, assigned_to, status, priority, ai_score, ai_score_tier, is_archived) values
      ('${L1}','${ORG_A}','Alice Smith','alice@x.com','ACME','Manual Entry','${U_SALES_A}','New','Normal',null,null,false),
      ('${L2}','${ORG_A}','Bob Jones','bob@x.com','Beta','Manual Entry',null,'Qualified','High',80,'Hot',false),
      ('${L3}','${ORG_B}','Carol White','carol@x.com','Gamma','Website Form',null,'New','Normal',null,null,false),
      ('${L4}','${ORG_A}','Dave Brown','dave@x.com','Delta','Manual Entry',null,'New','Normal',null,null,true)`);

    // helper: run a query as a given JWT user (transaction + role + claims)
    const asUser = async (sub: string, fn: () => Promise<any>) => {
      await c.query('begin');
      await c.query('set local role authenticated');
      await c.query(`set local request.jwt.claims = '${JSON.stringify({ sub })}'`);
      try { return await fn(); } finally { await c.query('rollback'); }
    };
    const pgq = async (_label: string, sql: string, params?: any[]) => {
      try { const r = await c.query(sql, params); return { rowCount: r.rowCount, rows: r.rows }; }
      catch (e: any) { return { error: e.message }; }
    };

    // ======================================================================
    section('SCHEMA CONSTRAINTS');
    // ======================================================================
    let r = await pgq('bad status', `insert into leads(organization_id,full_name,email,company,status) values ('${ORG_A}','X','bad1@x.com','C','Bogus')`);
    check('CHECK rejects invalid status', !!r.error, r.error?.slice(0, 60));
    r = await pgq('bad tier', `insert into leads(organization_id,full_name,email,company,ai_score_tier) values ('${ORG_A}','X','bad2@x.com','C','Ultra')`);
    check('CHECK rejects invalid ai_score_tier', !!r.error);
    r = await pgq('bad priority', `insert into leads(organization_id,full_name,email,company,priority) values ('${ORG_A}','X','bad3@x.com','C','Urgent')`);
    check('CHECK rejects invalid priority', !!r.error);
    r = await pgq('missing company', `insert into leads(organization_id,full_name,email) values ('${ORG_A}','X','bad4@x.com')`);
    check('NOT NULL rejects missing company', !!r.error);
    r = await pgq('fk org', `insert into leads(organization_id,full_name,email,company) values ('00000000-0000-4000-8000-000000000000','X','bad5@x.com','C')`);
    check('FK rejects unknown organization_id', !!r.error);
    r = await pgq('fk assignee', `insert into leads(organization_id,full_name,email,company,assigned_to) values ('${ORG_A}','X','bad6@x.com','C','00000000-0000-4000-8000-000000000000')`);
    check('FK rejects assigned_to not in auth.users', !!r.error);

    // ======================================================================
    section('RLS — organization isolation (authenticated)');
    // ======================================================================
    let res = await asUser(U_OWNER_A, () => pgq('selA', 'select count(*)::int as n from leads'));
    check('Owner A sees only orgA leads (3: L1,L2,L4)', res.rows?.[0]?.n === 3, res.rows?.[0]);
    res = await asUser(U_OWNER_B, () => pgq('selB', 'select count(*)::int as n from leads'));
    check('Owner B sees only orgB leads (1: L3)', res.rows?.[0]?.n === 1, res.rows?.[0]);
    res = await asUser(U_NON_MEMBER, () => pgq('selX', 'select count(*)::int as n from leads'));
    check('Non-member sees 0 leads', res.rows?.[0]?.n === 0, res.rows?.[0]);

    // Cross-org writes blocked by RLS
    res = await asUser(U_OWNER_A, () => pgq('updB', `update leads set status='Lost' where id='${L3}'`));
    check('Owner A cannot UPDATE orgB lead (0 rows)', res.rowCount === 0, `rowCount=${res.rowCount}`);
    res = await asUser(U_OWNER_A, () => pgq('delB', `delete from leads where id='${L3}'`));
    check('Owner A cannot DELETE orgB lead (0 rows)', res.rowCount === 0, `rowCount=${res.rowCount}`);
    res = await asUser(U_OWNER_A, () => pgq('insB', `insert into leads(organization_id,full_name,email,company) values ('${ORG_B}','X','x@x.com','C')`));
    check('Owner A cannot INSERT into orgB (WITH CHECK violated)', !!res.error, res.error?.slice(0, 60));
    res = await pgq('L3 intact', `select status from leads where id='${L3}'`);
    check('orgB lead unchanged after blocked writes', res.rows?.[0]?.status === 'New', res.rows?.[0]);

    // ======================================================================
    section('RLS — role matrix (Owner/Admin vs Sales Rep vs non-member)');
    // ======================================================================
    res = await asUser(U_ADMIN_A, () => pgq('delA', `delete from leads where id='${L2}'`));
    check('Admin A deletes own-org lead (1 row)', res.rowCount === 1, `rowCount=${res.rowCount}`);
    res = await asUser(U_ADMIN_A, () => pgq('delB2', `delete from leads where id='${L3}'`));
    check('Admin A cannot delete orgB lead (0 rows)', res.rowCount === 0, `rowCount=${res.rowCount}`);
    res = await asUser(U_SALES_A, () => pgq('updAssigned', `update leads set status='Contacted' where id='${L1}'`));
    check('Sales A updates own ASSIGNED lead (1 row)', res.rowCount === 1, `rowCount=${res.rowCount}`);
    res = await asUser(U_SALES_A, () => pgq('updFree', `update leads set status='Lost' where id='${L2}'`));
    check('Sales A cannot update non-assigned lead (0 rows)', res.rowCount === 0, `rowCount=${res.rowCount}`);
    res = await asUser(U_SALES_A, () => pgq('delAssigned', `delete from leads where id='${L1}'`));
    check('Sales A cannot DELETE any lead (0 rows; delete is admin-only)', res.rowCount === 0, `rowCount=${res.rowCount}`);

    // ======================================================================
    section('RLS — lead notes & activities (org-scoped + admin rules)');
    // ======================================================================
    await c.query(`insert into lead_notes(id, organization_id, lead_id, content, created_by) values (gen_random_uuid(),'${ORG_A}','${L1}','secret note','${U_OWNER_A}') on conflict do nothing`);
    await c.query(`insert into lead_activities(id, organization_id, lead_id, activity_type, description, created_by) values (gen_random_uuid(),'${ORG_A}','${L1}','created','Lead created','${U_OWNER_A}') on conflict do nothing`);
    res = await asUser(U_OWNER_B, () => pgq('selNoteB', 'select count(*)::int as n from lead_notes'));
    check('Owner B cannot see orgA notes (0)', res.rows?.[0]?.n === 0, res.rows?.[0]);
    res = await asUser(U_OWNER_B, () => pgq('selActB', 'select count(*)::int as n from lead_activities'));
    check('Owner B cannot see orgA activities (0)', res.rows?.[0]?.n === 0, res.rows?.[0]);
    res = await asUser(U_SALES_A, () => pgq('insNote', `insert into lead_notes(organization_id, lead_id, content, created_by) values ('${ORG_A}','${L1}','n','${U_SALES_A}')`));
    check('Sales A can add note on own-org lead (1 row)', res.rowCount === 1, `rowCount=${res.rowCount}`);
    // note update: admin can edit any note in org; sales rep cannot edit someone else's note
    // (the note above was created by U_OWNER_A)
    res = await asUser(U_SALES_A, () => pgq('updNoteOther', `update lead_notes set content='hacked' where created_by='${U_OWNER_A}'`));
    check('Sales A cannot edit another user\'s note (0 rows)', res.rowCount === 0, `rowCount=${res.rowCount}`);
    res = await asUser(U_ADMIN_A, () => pgq('updNoteAdmin', `update lead_notes set content='edited by admin' where created_by='${U_OWNER_A}'`));
    check('Admin A can edit any note in org (>=1 row)', (res.rowCount ?? 0) >= 1, `rowCount=${res.rowCount}`);

    // ======================================================================
    section('Filter / pagination / sort semantics (service query logic)');
    // ======================================================================
    res = await pgq('f status', `select count(*)::int as n from leads where organization_id='${ORG_A}' and status='Qualified' and is_archived=false`);
    check('filter status=Qualified (orgA, non-archived) = 1', res.rows?.[0]?.n === 1, res.rows?.[0]);
    res = await pgq('f tier', `select count(*)::int as n from leads where organization_id='${ORG_A}' and ai_score_tier='Hot' and is_archived=false`);
    check('filter ai tier=Hot (orgA, non-archived) = 1', res.rows?.[0]?.n === 1, res.rows?.[0]);
    res = await pgq('f search email dotted', `select count(*)::int as n from leads where email ilike '%carol@x.com%'`);
    check('search email with dot (ilike) = 1 (carol)', res.rows?.[0]?.n === 1, res.rows?.[0]);
    res = await pgq('f search name', `select count(*)::int as n from leads where (full_name ilike '%alice%' or email ilike '%alice%' or phone ilike '%alice%')`);
    check('search full_name/email/phone for alice = 1', res.rows?.[0]?.n === 1, res.rows?.[0]);
    res = await pgq('total orgA nonarchived', `select count(*)::int as n from leads where organization_id='${ORG_A}' and is_archived=false`);
    check('total orgA non-archived = 2 (L1,L2)', res.rows?.[0]?.n === 2, res.rows?.[0]);
    // sort + pagination
    const ordered = await pgq('sort', `select full_name from leads where organization_id='${ORG_A}' and is_archived=false order by full_name asc, id asc`);
    const names = (ordered.rows ?? []).map((x: any) => x.full_name);
    check('sort full_name asc -> Bob,Bob?/Alice,Dave ordering correct', names.length === 2 && names[0] < names[1], names);
    const page0 = await pgq('page0', `select full_name from leads where organization_id='${ORG_A}' and is_archived=false order by full_name asc, id asc limit 1 offset 0`);
    const page1 = await pgq('page1', `select full_name from leads where organization_id='${ORG_A}' and is_archived=false order by full_name asc, id asc limit 1 offset 1`);
    check('pagination page1 (offset0) != page2 (offset1)', page0.rows?.[0]?.full_name !== page1.rows?.[0]?.full_name, [page0.rows?.[0]?.full_name, page1.rows?.[0]?.full_name]);

    // ======================================================================
    section('Public-intake dedupe semantics (org+email within 24h)');
    // ======================================================================
    const dedupeSql = (email: string) => `select id from leads where organization_id='${ORG_A}' and lower(email)=lower('${email}') and created_at >= now() - interval '24 hours' order by created_at desc limit 1`;
    res = await pgq('dedupe existing', dedupeSql('alice@x.com'));
    check('dedupe finds existing lead for alice@x.com (1)', res.rows?.length === 1, res.rows);
    res = await pgq('dedupe new', dedupeSql('nobody@x.com'));
    check('dedupe returns 0 for new email', (res.rows?.length ?? 0) === 0, res.rows);

    // ======================================================================
    await cleanup(c);
    console.log(`\n════════ RESULT: ${pass} passed, ${fail} failed ════════`);
    if (fail > 0) {
      console.log('Failures:'); failures.forEach((f) => console.log('  - ' + f));
      process.exitCode = 1;
    }
  } catch (e: any) {
    console.error('SUITE ERROR:', e?.message ?? e);
    process.exitCode = 2;
  } finally {
    c.release();
    await pool.end();
  }
}

async function cleanup(c: pg.PoolClient) {
  // FK-safe order
  await c.query(`delete from lead_activities where lead_id in ('${L1}','${L2}','${L3}','${L4}')`).catch(() => {});
  await c.query(`delete from lead_notes where lead_id in ('${L1}','${L2}','${L3}','${L4}')`).catch(() => {});
  await c.query(`delete from lead_qualifications where lead_id in ('${L1}','${L2}','${L3}','${L4}')`).catch(() => {});
  await c.query(`delete from leads where id in ('${L1}','${L2}','${L3}','${L4}')`).catch(() => {});
  await c.query(`delete from organization_members where organization_id in ('${ORG_A}','${ORG_B}')`).catch(() => {});
  await c.query(`delete from organizations where id in ('${ORG_A}','${ORG_B}')`).catch(() => {});
  await c.query(`delete from auth.users where id in ('${U_OWNER_A}','${U_ADMIN_A}','${U_SALES_A}','${U_OWNER_B}','${U_NON_MEMBER}')`).catch(() => {});
}

main();
