/* eslint-disable @typescript-eslint/no-explicit-any -- in-memory fake + dynamic fixtures. */
/**
 * Phase 5 MOCKED analytics + automation-history tests (HTTP-level).
 *
 * Exercises the REAL routes (/api/analytics/overview, /api/automations/:orgId/
 * executions, /api/automations/:orgId/workflows), JWT auth, RBAC membership,
 * Zod validation, the real analytics/executions/workflows service layer, and the
 * error handler — with the Supabase data layer replaced by an in-memory fake
 * (MOCKED tests). The analytics_overview RPC is modeled by the fake (which records
 * the args, so we assert the service passes the MEMBERSHIP org — never a
 * client-supplied org — and the date range). Real PostgreSQL aggregation is
 * verified separately in src/tests/analytics-db-verification.ts (real-PG).
 *
 * Run: npm run test:integration  (vitest)
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import request from 'supertest';
import { SignJWT } from 'jose';

const h = vi.hoisted(() => ({ fake: null as any }));

vi.mock('../src/db/supabase.js', () => ({ getSupabaseAdmin: () => h.fake }));

import { AnalyticsOverviewResponseSchema, ExecutionListResponseSchema, WorkflowListResponseSchema } from '@ai-leadflow/shared';
import { FakeSupabase } from './fake-supabase.js';
import { createApp } from '../src/app.js';
import { resetRateLimits } from '../src/middleware/rateLimit.js';

const JWT_SECRET = new TextEncoder().encode('test-jwt-secret-for-analytics-only!');
const SUPABASE_URL = 'https://test.supabase.co';
const ISSUER = `${SUPABASE_URL}/auth/v1`;

const ORG_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORG_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const USER_A = '11111111-1111-4111-8111-111111111111'; // Owner ORG_A
const USER_B = '22222222-2222-4222-8222-222222222222'; // Admin ORG_A
const USER_D = '44444444-4444-4444-8444-444444444444'; // Owner ORG_B (not in ORG_A)

const now = new Date().toISOString();

function execRow(id: string, org: string, status: string, startedAt: string) {
  return { id, organization_id: org, workflow_id: 'ffffffff-0001-4000-8000-000000000001', approval_id: null, status,
    result: { ok: true }, error_message: null,
    idempotency_key: `key-${id}`, started_at: startedAt, completed_at: null, duration_ms: 100, created_at: startedAt };
}
function wfRow(id: string, org: string, name: string) {
  return { id, organization_id: org, name, workflow_type: 'Approved Follow-up', description: null,
    config: {}, is_active: true, created_at: now, updated_at: now };
}

async function signToken(sub: string) {
  return new SignJWT({}).setProtectedHeader({ alg: 'HS256' }).setSubject(sub)
    .setIssuer(ISSUER).setAudience('authenticated').setIssuedAt().setExpirationTime('1h').sign(JWT_SECRET);
}
const TOKENS: Record<string, string> = {};
const as = (sub: string) => ({ Authorization: `Bearer ${TOKENS[sub]}` });

let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  process.env.SUPABASE_URL = SUPABASE_URL;
  process.env.SUPABASE_JWT_SECRET = 'test-jwt-secret-for-analytics-only!';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role';
  process.env.NODE_ENV = 'test';
  process.env.CORS_ORIGIN = 'http://localhost:5173';
  app = createApp();
  for (const u of [USER_A, USER_B, USER_D]) TOKENS[u] = await signToken(u);
});
beforeEach(() => {
  h.fake = new FakeSupabase();
  h.fake.seed('organizations',
    { id: ORG_A, name: 'Org A', slug: 'org-a', created_at: now, updated_at: now },
    { id: ORG_B, name: 'Org B', slug: 'org-b', created_at: now, updated_at: now });
  h.fake.seed('organization_members',
    { id: 'm1', organization_id: ORG_A, user_id: USER_A, role: 'Owner', joined_at: now, created_at: now, updated_at: now },
    { id: 'm2', organization_id: ORG_A, user_id: USER_B, role: 'Admin', joined_at: now, created_at: now, updated_at: now },
    { id: 'm4', organization_id: ORG_B, user_id: USER_D, role: 'Owner', joined_at: now, created_at: now, updated_at: now });
  h.fake.seed('leads',
    { id: 'aaaaaaaa-0001-4000-8000-000000000001', organization_id: ORG_A, full_name: 'A', email: 'a@x.com', company: 'C', lead_source: 'Website', status: 'New', priority: 'Normal', is_archived: false, created_at: now, updated_at: now },
    { id: 'bbbbbbbb-0001-4000-8000-000000000001', organization_id: ORG_B, full_name: 'B', email: 'b@x.com', company: 'C', lead_source: 'Website', status: 'New', priority: 'Normal', is_archived: false, created_at: now, updated_at: now });
  // executions: 2 for ORG_A (newer first), 1 for ORG_B (must not leak)
  h.fake.seed('automation_executions',
    execRow('eeeeeeee-0001-4000-8000-000000000001', ORG_A, 'success', '2026-12-18T00:00:00Z'),
    execRow('eeeeeeee-0002-4000-8000-000000000002', ORG_A, 'failed', '2026-12-19T00:00:00Z'),
    execRow('eeeeeeee-0003-4000-8000-000000000003', ORG_B, 'success', '2026-12-20T00:00:00Z'));
  h.fake.seed('automation_workflows',
    wfRow('ffffffff-0001-4000-8000-000000000001', ORG_A, 'A WF'),
    wfRow('ffffffff-0002-4000-8000-000000000002', ORG_B, 'B WF'));
  resetRateLimits();
});
afterAll(() => { vi.unstubAllGlobals(); });

describe('Phase 5: analytics overview (real aggregation RPC, org-scoped)', () => {
  it('rejects excessive analytics windows before querying the RPC',async()=>{
    await request(app).get('/api/analytics/overview').set(as(USER_B)).set('x-organization-id',ORG_A)
      .query({from:'2020-01-01T00:00:00Z',to:'2025-01-01T00:00:00Z'}).expect(400);
    expect(h.fake.lastRpc).toBeNull();
  });
  it('returns the aggregation and calls the RPC with the MEMBERSHIP org (not a client org)', async () => {
    const res = await request(app).get('/api/analytics/overview').set(as(USER_B)).set('x-organization-id', ORG_A);
    expect(res.status).toBe(200);
    expect(AnalyticsOverviewResponseSchema.parse(res.body).organizationId).toBe(ORG_A);
    expect(res.body.daily).toBeDefined();
    expect(res.body.sources).toBeDefined();
    expect(res.body.pipeline).toBeDefined();
    // the RPC was invoked with the membership org (ORG_A), never a client-supplied org
    expect(h.fake.lastRpc?.fn).toBe('analytics_overview');
    expect(h.fake.lastRpc?.args.p_organization_id).toBe(ORG_A);
    expect(h.fake.lastRpc?.args.p_from).toBeNull();   // default range when not supplied
    expect(h.fake.lastRpc?.args.p_to).toBeNull();
  });

  it('passes an explicit date range through to the RPC', async () => {
    const from = '2026-12-01T00:00:00.000Z';
    const to = '2026-12-31T23:59:59.999Z';
    const res = await request(app).get('/api/analytics/overview').query({ from, to })
      .set(as(USER_B)).set('x-organization-id', ORG_A);
    expect(res.status).toBe(200);
    expect(h.fake.lastRpc?.args.p_from).toBe(from);
    expect(h.fake.lastRpc?.args.p_to).toBe(to);
  });

  it('returns 400 (not 200 with an error object) for an inverted date range', async () => {
    const res = await request(app).get('/api/analytics/overview')
      .query({ from: '2026-12-31T23:59:59.999Z', to: '2026-12-01T00:00:00.000Z' })
      .set(as(USER_B)).set('x-organization-id', ORG_A);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_RANGE');
  });

  it('scopes each organization to its own data (ORG_B overview uses ORG_B)', async () => {
    const res = await request(app).get('/api/analytics/overview').set(as(USER_D)).set('x-organization-id', ORG_B);
    expect(res.status).toBe(200);
    expect(h.fake.lastRpc?.args.p_organization_id).toBe(ORG_B);
  });

  it('forbids a non-member from viewing an organization (403) and does not call the RPC', async () => {
    const res = await request(app).get('/api/analytics/overview').set(as(USER_D)).set('x-organization-id', ORG_A);
    expect(res.status).toBe(403);
    expect(h.fake.lastRpc).toBeNull(); // no RPC call for a non-member
  });
});

describe('Phase 5: automation execution history + workflows (org-scoped, paginated)', () => {
  it('lists execution history org-scoped and paginated (excludes other organizations)', async () => {
    const res = await request(app).get('/api/automations/' + ORG_A + '/executions?limit=2').set(as(USER_B));
    expect(res.status).toBe(200);
    ExecutionListResponseSchema.parse(res.body);
    expect(res.body.executions).toHaveLength(2);
    const ids = res.body.executions.map((e: any) => e.id);
    expect(ids).not.toContain('eeeeeeee-0003-4000-8000-000000000003'); // ORG_B execution excluded
    // ordered by started_at desc (the 2026-12-19 one first)
    expect(ids[0]).toBe('eeeeeeee-0002-4000-8000-000000000002');
    // pagination: offset 1 returns the remaining ORG_A execution
    const page2 = await request(app).get('/api/automations/' + ORG_A + '/executions?limit=1&offset=1').set(as(USER_B));
    expect(page2.status).toBe(200);
    expect(page2.body.executions.map((e: any) => e.id)).toEqual(['eeeeeeee-0001-4000-8000-000000000001']);
  });

  it('lists workflows org-scoped (excludes other organizations)', async () => {
    const res = await request(app).get('/api/automations/' + ORG_A + '/workflows').set(as(USER_B));
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].id).toBe('ffffffff-0001-4000-8000-000000000001');
    expect(WorkflowListResponseSchema.parse(res.body)[0].organizationId).toBe(ORG_A);
    expect(res.body.some((w: any) => w.id === 'ffffffff-0002-4000-8000-000000000002')).toBe(false); // ORG_B workflow excluded
  });

  it('forbids a non-member from listing executions/workflows (403)', async () => {
    const ex = await request(app).get('/api/automations/' + ORG_A + '/executions').set(as(USER_D));
    expect(ex.status).toBe(403);
    const wf = await request(app).get('/api/automations/' + ORG_A + '/workflows').set(as(USER_D));
    expect(wf.status).toBe(403);
  });
});
