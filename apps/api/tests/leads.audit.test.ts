/* eslint-disable @typescript-eslint/no-explicit-any -- the in-memory fake and
 * per-test fixtures are intentionally dynamically typed. */
/**
 * Phase 3 MOCKED HTTP/API integration tests.
 *
 * Exercises the REAL Express routes, JWT auth middleware, RBAC membership
 * middleware, Zod validation, the real leads service, and the central error
 * handler — with the Supabase (service-role) data layer replaced by an
 * in-memory fake (tests/fake-supabase.ts). These are MOCKED tests; they are
 * NOT real PostgreSQL integration. Real-Postgres coverage lives in
 * src/tests/leads-db-verification.ts (pg). Actual Supabase REST integration is
 * not available locally (no PostgREST/Supabase stack) and is reported as
 * unverified.
 *
 * Run: npm run test:integration  (vitest)
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import request from 'supertest';
import { SignJWT } from 'jose';

const h = vi.hoisted(() => ({ fake: null as any }));

vi.mock('../src/db/supabase.js', () => ({
  getSupabaseAdmin: () => h.fake,
}));

import { PublicLeadIngestResponseSchema, OrganizationResponseSchema, OrganizationListResponseSchema, MemberListResponseSchema, CreateOrganizationResponseSchema } from '@ai-leadflow/shared';
import { FakeSupabase } from './fake-supabase.js';
import { createApp } from '../src/app.js';
import { resetRateLimits } from '../src/middleware/rateLimit.js';

const JWT_SECRET = new TextEncoder().encode('test-jwt-secret-for-phase3-integration-only!');
const SUPABASE_URL = 'https://test.supabase.co';
const ISSUER = `${SUPABASE_URL}/auth/v1`;

const ORG_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORG_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const USER_A = '11111111-1111-4111-8111-111111111111'; // Owner of ORG_A
const USER_B = '22222222-2222-4222-8222-222222222222'; // Admin of ORG_A
const USER_C = '33333333-3333-4333-8333-333333333333'; // Sales Rep of ORG_A
const USER_D = '44444444-4444-4444-8444-444444444444'; // Owner of ORG_B
const L1 = 'aaaaaaaa-0001-4000-8000-000000000001'; // ORG_A, assigned USER_C, New
const L2 = 'aaaaaaaa-0002-4000-8000-000000000002'; // ORG_A, unassigned, Qualified/Hot
const L3 = 'bbbbbbbb-0003-4000-8000-000000000003'; // ORG_B, unassigned, New
const L4 = 'aaaaaaaa-0004-4000-8000-000000000004'; // ORG_A, archived, New
const NOTE_BY_A = 'aaaaaaaa-00a1-4000-8000-0000000000aa';

const now = new Date().toISOString();

function leadRow(id: string, organizationId: string, fullName: string, email: string, opts: any = {}) {
  return {
    id, organization_id: organizationId, full_name: fullName, email, phone: opts.phone ?? null,
    company: opts.company ?? 'ACME', lead_source: opts.lead_source ?? 'Manual Entry',
    interested_service: opts.interested_service ?? null, enquiry_message: opts.enquiry_message ?? null,
    assigned_to: opts.assigned_to ?? null, status: opts.status ?? 'New',
    qualification_revision: opts.qualification_revision, priority: opts.priority ?? 'Normal', ai_score: opts.ai_score ?? null,
    ai_score_tier: opts.ai_score_tier ?? null, is_archived: opts.is_archived ?? false,
    created_at: opts.created_at ?? now, updated_at: now,
  };
}

function seedDefault(fake: FakeSupabase) {
  fake.seed('organizations',
    { id: ORG_A, name: 'Org A', slug: 'org-a', created_at: now, updated_at: now },
    { id: ORG_B, name: 'Org B', slug: 'org-b', created_at: now, updated_at: now });
  fake.seed('organization_members',
    { id: 'm1', organization_id: ORG_A, user_id: USER_A, role: 'Owner', joined_at: now, created_at: now, updated_at: now },
    { id: 'm2', organization_id: ORG_A, user_id: USER_B, role: 'Admin', joined_at: now, created_at: now, updated_at: now },
    { id: 'm3', organization_id: ORG_A, user_id: USER_C, role: 'Sales Representative', joined_at: now, created_at: now, updated_at: now },
    { id: 'm4', organization_id: ORG_B, user_id: USER_D, role: 'Owner', joined_at: now, created_at: now, updated_at: now });
  fake.seed('leads',
    leadRow(L1, ORG_A, 'Alice Smith', 'alice@x.com', { assigned_to: USER_C, status: 'New' }),
    leadRow(L2, ORG_A, 'Bob Jones', 'bob@x.com', { status: 'Qualified', priority: 'High', qualification_revision: L2, ai_score: 80, ai_score_tier: 'Hot' }),
    leadRow(L3, ORG_B, 'Carol White', 'carol@x.com', { status: 'New' }),
    leadRow(L4, ORG_A, 'Dave Brown', 'dave@x.com', { status: 'New', is_archived: true }),
  );
  fake.seed('lead_qualifications', { organization_id: ORG_A, lead_id: L2, input_revision:L2, id:crypto.randomUUID(), created_at:now,
    customer_intent:'Interested', qualification_summary:'Interested', ai_score: 93, ai_score_tier: 'Hot', status: 'completed' });
  fake.seed('lead_activities',
    { id: 'act1', organization_id: ORG_A, lead_id: L1, activity_type: 'created', description: 'Lead created', metadata: null, created_by: USER_A, created_at: now },
  );
  fake.seed('lead_notes',
    { id: NOTE_BY_A, organization_id: ORG_A, lead_id: L1, content: 'Seeded note by owner', created_by: USER_A, created_at: now, updated_at: now },
  );
}

async function signToken(sub: string, email?: string) {
  const payload: any = { email };
  const jwt = new SignJWT(payload).setProtectedHeader({ alg: 'HS256' }).setSubject(sub)
    .setIssuer(ISSUER).setAudience('authenticated').setIssuedAt().setExpirationTime('1h');
  return jwt.sign(JWT_SECRET);
}

let app: ReturnType<typeof createApp>;
const as = async (sub: string) => ({ Authorization: `Bearer ${await signToken(sub)}` });

beforeAll(() => {
  process.env.SUPABASE_URL = SUPABASE_URL;
  process.env.SUPABASE_JWT_SECRET = 'test-jwt-secret-for-phase3-integration-only!';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role';
  process.env.NODE_ENV = 'test';
  process.env.CORS_ORIGIN = 'http://localhost:5173';
  app = createApp();
});

beforeEach(() => {
  h.fake = new FakeSupabase();
  seedDefault(h.fake);
  resetRateLimits();
});

afterAll(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_JWT_SECRET;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
});

// ===========================================================================
// Authentication on private routes
// ===========================================================================
describe('Lead routes require authentication', () => {
  it('GET /api/leads/:orgId returns 401 without token', async () => {
    const res = await request(app).get(`/api/leads/${ORG_A}`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });
  it('GET /api/leads/:orgId returns 401 with a malformed token', async () => {
    const res = await request(app).get(`/api/leads/${ORG_A}`).set('Authorization', 'Bearer garbage');
    expect(res.status).toBe(401);
  });
  it('returns 403 for a user who is not a member of the org in the URL', async () => {
    // USER_D belongs to ORG_B only; requesting ORG_A leads -> not a member.
    const res = await request(app).get(`/api/leads/${ORG_A}`).set(await as(USER_D));
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });
});

// ===========================================================================
// Lead CRUD
// ===========================================================================
describe('Lead CRUD (authenticated)', () => {
  it('creates a lead as a Sales Rep with status New, no assignment, no AI score', async () => {
    const res = await request(app).post(`/api/leads/${ORG_A}`)
      .set(await as(USER_C))
      .send({ full_name: 'Eve New', email: 'eve@x.com', company: 'NewCo', phone: '555', enquiry_message: 'Hello' });
    expect(res.status).toBe(201);
    expect(res.body.fullName).toBe('Eve New');
    expect(res.body.organizationId).toBe(ORG_A);
    expect(res.body.status).toBe('New');
    expect(res.body.assignedTo).toBeUndefined();
    // AI qualification must NOT be settable/present on ordinary create.
    expect(res.body.aiScore).toBeUndefined();
    expect(res.body.aiScoreTier).toBeUndefined();
    // A 'created' activity should be recorded.
    const acts = h.fake.get('lead_activities').filter((a: any) => a.lead_id === res.body.id);
    expect(acts.some((a: any) => a.activity_type === 'created')).toBe(true);
  });

  it('rejects create with an AI qualification field (privilege/AI separation)', async () => {
    const res = await request(app).post(`/api/leads/${ORG_A}`)
      .set(await as(USER_C))
      .send({ full_name: 'X', email: 'x@x.com', company: 'C', ai_score: 99, ai_score_tier: 'Hot' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('rejects create with an organization_id from the client (cannot choose tenant)', async () => {
    const res = await request(app).post(`/api/leads/${ORG_A}`)
      .set(await as(USER_C))
      .send({ full_name: 'X', email: 'x@x.com', company: 'C', organization_id: ORG_B });
    expect(res.status).toBe(400);
  });

  it('rejects create with invalid email / missing company', async () => {
    const badEmail = await request(app).post(`/api/leads/${ORG_A}`).set(await as(USER_C))
      .send({ full_name: 'X', email: 'not-an-email', company: 'C' });
    expect(badEmail.status).toBe(400);
    const noCompany = await request(app).post(`/api/leads/${ORG_A}`).set(await as(USER_C))
      .send({ full_name: 'X', email: 'x@x.com' });
    expect(noCompany.status).toBe(400);
  });

  it('rejects create with an assignee who is not an org member', async () => {
    const res = await request(app).post(`/api/leads/${ORG_A}`)
      .set(await as(USER_C))
      .send({ full_name: 'X', email: 'x@x.com', company: 'C', assigned_to: USER_D }); // USER_D in ORG_B
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_ASSIGNEE');
  });

  it('retrieves a lead with qualification/activities/notes; cross-org returns 403/404', async () => {
    const ok = await request(app).get(`/api/leads/${ORG_A}/${L1}`).set(await as(USER_C));
    expect(ok.status).toBe(200);
    expect(ok.body.fullName).toBe('Alice Smith');
    expect(ok.body.activities.length).toBeGreaterThanOrEqual(1);
    expect(ok.body.notes.length).toBeGreaterThanOrEqual(1);

    // ORG_B member (USER_D) touching ORG_A -> 403 (not a member).
    const cross = await request(app).get(`/api/leads/${ORG_A}/${L1}`).set(await as(USER_D));
    expect(cross.status).toBe(403);

    // ORG_A member (USER_A) requesting a lead that lives in ORG_B under ORG_A -> 404 (scoped).
    const notHere = await request(app).get(`/api/leads/${ORG_A}/${L3}`).set(await as(USER_A));
    expect(notHere.status).toBe(404);

    // Nonexistent lead in ORG_A -> 404.
    const missing = await request(app).get(`/api/leads/${ORG_A}/aaaaaaaa-ffff-4fff-8fff-ffffffffffff`).set(await as(USER_A));
    expect(missing.status).toBe(404);
  });

  it('updates a lead: assigned Sales Rep can update own; cannot reassign; non-assigned cannot update', async () => {
    // USER_C owns L1 -> update status ok.
    const upd = await request(app).patch(`/api/leads/${ORG_A}/${L1}`)
      .set(await as(USER_C)).send({ expectedUpdatedAt:h.fake.get('leads').find((l:any)=>l.id===L1).updated_at,  status: 'Contacted' });
    expect(upd.status).toBe(200);
    expect(upd.body.status).toBe('Contacted');
    await request(app).patch(`/api/leads/${ORG_A}/${L1}`).set(await as(USER_A)).send({company:'Old',expectedUpdatedAt:now}).expect(409);
    await request(app).patch(`/api/leads/${ORG_A}/${L1}`).set(await as(USER_A)).send({company:'Old'}).expect(400);
    expect(h.fake.get('leads').find((l:any)=>l.id===L1).company).not.toBe('Old');

    // USER_C tries to reassign L1 -> 403.
    const reassign = await request(app).patch(`/api/leads/${ORG_A}/${L1}`)
      .set(await as(USER_C)).send({ expectedUpdatedAt:h.fake.get('leads').find((l:any)=>l.id===L1).updated_at,  assigned_to: USER_A });
    expect(reassign.status).toBe(403);

    // USER_C (not assigned to L2) tries to update L2 -> 403.
    const notAssigned = await request(app).patch(`/api/leads/${ORG_A}/${L2}`)
      .set(await as(USER_C)).send({ expectedUpdatedAt:h.fake.get('leads').find((l:any)=>l.id===L2).updated_at,  status: 'Lost' });
    expect(notAssigned.status).toBe(403);

    // Admin USER_B can update L2; cannot inject AI fields.
    const adminUpd = await request(app).patch(`/api/leads/${ORG_A}/${L2}`)
      .set(await as(USER_B)).send({ expectedUpdatedAt:h.fake.get('leads').find((l:any)=>l.id===L2).updated_at,  priority: 'Low' });
    expect(adminUpd.status).toBe(200);
    const aiInjection = await request(app).patch(`/api/leads/${ORG_A}/${L2}`)
      .set(await as(USER_B)).send({ expectedUpdatedAt:h.fake.get('leads').find((l:any)=>l.id===L2).updated_at,  ai_score: 100 });
    expect(aiInjection.status).toBe(400);
  });

  it('delete is Owner/Admin only; Sales Rep cannot delete even their own lead', async () => {
    // USER_C (sales rep) cannot delete L1 (assigned to them) — delete is admin-only.
    const repDel = await request(app).delete(`/api/leads/${ORG_A}/${L1}`).set(await as(USER_C));
    expect(repDel.status).toBe(403);
    // Admin USER_B deletes L2 -> 200; subsequent GET -> 404.
    const adminDel = await request(app).delete(`/api/leads/${ORG_A}/${L2}`).set(await as(USER_B));
    expect(adminDel.status).toBe(200);
    const after = await request(app).get(`/api/leads/${ORG_A}/${L2}`).set(await as(USER_A));
    expect(after.status).toBe(404);
    // ORG_A member cannot delete a lead in ORG_B via ORG_A path (scoped -> 404),
    // and cannot even target ORG_B URL (not a member -> 403).
    const cross = await request(app).delete(`/api/leads/${ORG_B}/${L3}`).set(await as(USER_A));
    expect(cross.status).toBe(403);
  });

  it('archived leads are hidden by default and included with includeArchived=true', async () => {
    const def = await request(app).get(`/api/leads/${ORG_A}`).set(await as(USER_A));
    expect(def.status).toBe(200);
    expect(def.body.data.every((l: any) => !l.isArchived)).toBe(true);
    expect(def.body.data.some((l: any) => l.id === L4)).toBe(false);
    const inc = await request(app).get(`/api/leads/${ORG_A}?includeArchived=true`).set(await as(USER_A));
    expect(inc.body.data.some((l: any) => l.id === L4)).toBe(true);
  });
});

// ===========================================================================
// Filtering, sorting, pagination
// ===========================================================================
describe('Filtering, sorting, pagination', () => {
  it('filters by lifecycle status', async () => {
    const res = await request(app).get(`/api/leads/${ORG_A}?status=Qualified`).set(await as(USER_A));
    expect(res.status).toBe(200);
    expect(res.body.data.every((l: any) => l.status === 'Qualified')).toBe(true);
    expect(res.body.data.map((l: any) => l.id)).toEqual([L2]);
  });

  it('filters by AI qualification tier (qualification category, separate from status)', async () => {
    const res = await request(app).get(`/api/leads/${ORG_A}?aiScoreTier=Hot`).set(await as(USER_A));
    expect(res.status).toBe(200);
    expect(res.body.data.map((l: any) => l.id)).toEqual([L2]);
    // L2 is Qualified but Hot — proving tier filter is independent of lifecycle status.
  });

  it('searches by name/email/company', async () => {
    const byName = await request(app).get(`/api/leads/${ORG_A}?q=Alice`).set(await as(USER_A));
    expect(byName.body.data.map((l: any) => l.id)).toEqual([L1]);
    const byEmail = await request(app).get(`/api/leads/${ORG_B}?q=carol@x.com`).set(await as(USER_D)); // ORG_B search
    expect(byEmail.body.data.map((l: any) => l.id)).toEqual([L3]);
  });

  it('sorts by a whitelisted field and rejects arbitrary columns', async () => {
    const sorted = await request(app).get(`/api/leads/${ORG_A}?sortBy=full_name&sortOrder=asc`).set(await as(USER_A));
    expect(sorted.status).toBe(200);
    const names = sorted.body.data.map((l: any) => l.fullName);
    expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));
    const bad = await request(app).get(`/api/leads/${ORG_A}?sortBy=password_hash`).set(await as(USER_A));
    expect(bad.status).toBe(400);
  });

  it('paginates with defaults/limits and reports totals', async () => {
    const calls = vi.spyOn(h.fake, 'from');
    const p1 = await request(app).get(`/api/leads/${ORG_A}?page=1&pageSize=1`).set(await as(USER_A));
    expect(calls.mock.calls.filter(([table]) => table === 'leads_with_qualification')).toHaveLength(1);
    calls.mockRestore();
    expect(p1.status).toBe(200);
    expect(p1.body.data).toHaveLength(1);
    // default excludes archived L4 -> total 2 (L1, L2)
    expect(p1.body.pagination.total).toBe(2);
    expect(p1.body.pagination.hasMore).toBe(true);
    const p2 = await request(app).get(`/api/leads/${ORG_A}?page=2&pageSize=1`).set(await as(USER_A));
    expect(p2.body.data).toHaveLength(1);
    expect(p2.body.pagination.hasMore).toBe(false);
    const tooBig = await request(app).get(`/api/leads/${ORG_A}?pageSize=101`).set(await as(USER_A));
    expect(tooBig.status).toBe(400);
    const zero = await request(app).get(`/api/leads/${ORG_A}?page=0`).set(await as(USER_A));
    expect(zero.status).toBe(400);
  });

  it('rejects invalid enum filters (status / tier)', async () => {
    const badStatus = await request(app).get(`/api/leads/${ORG_A}?status=Bogus`).set(await as(USER_A));
    expect(badStatus.status).toBe(400);
    const badTier = await request(app).get(`/api/leads/${ORG_A}?aiScoreTier=Ultra`).set(await as(USER_A));
    expect(badTier.status).toBe(400);
  });
});

// ===========================================================================
// Activity history and internal notes
// ===========================================================================
describe('Activity and internal notes', () => {
  it('lists activity history for a lead', async () => {
    const res = await request(app).get(`/api/leads/${ORG_A}/${L1}/activity`).set(await as(USER_C));
    expect(res.status).toBe(200);
    expect(res.body.data.some((a: any) => a.activityType === 'created')).toBe(true);
    // Cross-org activity access is blocked at membership (403).
    const cross = await request(app).get(`/api/leads/${ORG_B}/${L3}/activity`).set(await as(USER_A));
    expect(cross.status).toBe(403);
  });

  it('creates/reads/updates/deletes notes with author-or-admin enforcement', async () => {
    // Sales Rep creates a note on their lead L1.
    const created = await request(app).post(`/api/leads/${ORG_A}/${L1}/notes`)
      .set(await as(USER_C)).send({ content: 'Following up' });
    expect(created.status).toBe(201);
    expect(created.body.content).toBe('Following up');
    expect(created.body.createdBy).toBe(USER_C);

    // Author (USER_C) can edit their own note.
    const edited = await request(app).patch(`/api/leads/${ORG_A}/${L1}/notes/${created.body.id}`)
      .set(await as(USER_C)).send({ content: 'Following up (revised)' });
    expect(edited.status).toBe(200);
    expect(edited.body.content).toBe('Following up (revised)');

    // USER_C cannot edit the seeded note authored by USER_A (not author, not admin).
    const editOthers = await request(app).patch(`/api/leads/${ORG_A}/${L1}/notes/${NOTE_BY_A}`)
      .set(await as(USER_C)).send({ content: 'sneaky' });
    expect(editOthers.status).toBe(403);

    // Admin USER_B can edit it.
    const adminEdit = await request(app).patch(`/api/leads/${ORG_A}/${L1}/notes/${NOTE_BY_A}`)
      .set(await as(USER_B)).send({ content: 'edited by admin' });
    expect(adminEdit.status).toBe(200);

    // USER_C cannot delete the admin-edited (USER_A) note; admin can.
    const delOthers = await request(app).delete(`/api/leads/${ORG_A}/${L1}/notes/${NOTE_BY_A}`).set(await as(USER_C));
    expect(delOthers.status).toBe(403);
    const delAdmin = await request(app).delete(`/api/leads/${ORG_A}/${L1}/notes/${NOTE_BY_A}`).set(await as(USER_B));
    expect(delAdmin.status).toBe(200);

    // Listing notes reflects deletions.
    const list = await request(app).get(`/api/leads/${ORG_A}/${L1}/notes`).set(await as(USER_C));
    expect(list.body.data.every((n: any) => n.id !== NOTE_BY_A)).toBe(true);
  });

  it('records a notes_added activity when a note is created', async () => {
    const before = h.fake.get('lead_activities').length;
    await request(app).post(`/api/leads/${ORG_A}/${L1}/notes`).set(await as(USER_C)).send({ content: 'activity check' });
    const after = h.fake.get('lead_activities');
    expect(after.length).toBe(before + 1);
    expect(after.some((a: any) => a.activity_type === 'notes_added' && a.lead_id === L1)).toBe(true);
  });
});

// ===========================================================================
// Public website intake (no auth) + abuse protection
// ===========================================================================
describe('Public website intake', () => {
  const validPayload = { organization_id: ORG_A, full_name: 'Web Lead', email: 'web@x.com', company: 'WebCo', message: 'I am interested' };

  it('accepts a valid submission, storing source=Website Form, status New, no assignment/AI', async () => {
    const res = await request(app).post('/api/public/leads').send(validPayload);
    expect(res.status).toBe(202);
    expect(PublicLeadIngestResponseSchema.parse(res.body)).toEqual({success:true});
    const stored = h.fake.get('leads').find((r:any) => r.email === validPayload.email);
    expect(stored).toMatchObject({lead_source:'Website Form',status:'New',assigned_to:null});
    expect(stored.ai_score).toBeUndefined();
    // A 'created' activity is recorded.
    const acts = h.fake.get('lead_activities').filter((a: any) => a.lead_id === stored.id);
    expect(acts.some((a: any) => a.activity_type === 'created')).toBe(true);
  });

  it('does not distinguish unknown or inconsistent tenant identifiers', async () => {
    const n=h.fake.get('leads').length;
    for (const target of [{organization_slug:'unknown'}, {organization_id:ORG_A,organization_slug:'org-b'},
      {organization_id:'99999999-9999-4999-8999-999999999999'}]) {
      const r=await request(app).post('/api/public/leads').send({...validPayload,organization_id:undefined,...target}).expect(202);
      expect(r.body).toEqual({success:true});
    }
    expect(h.fake.get('leads')).toHaveLength(n);
  });

  it.each(['\u0000','\ud800','\udfff'])('rejects unsupported database text before resolving any tenant (%j)',async bad=>{
    for (const destination of [{organization_id:ORG_A},{organization_slug:'unknown'},{organization_id:ORG_A,website:'trap'}]) {
      const response=await request(app).post('/api/public/leads').send({
        ...validPayload,organization_id:undefined,...destination,company:'Example'+bad,
      }).expect(400);
      expect(response.body.error.code).toBe('VALIDATION_ERROR');
      expect(h.fake.lastRpc).toBeNull();
    }
  });
  it('preserves valid supplementary Unicode in public submissions',async()=>{
    const company='Example \u{1f680}';
    await request(app).post('/api/public/leads').send({...validPayload,company}).expect(202);
    expect(h.fake.get('leads').some((l:any)=>l.company===company)).toBe(true);
  });
  it('accepts a public organization slug', async () => {
    const res = await request(app).post('/api/public/leads')
      .send({ organization_slug: 'org-b', full_name: 'Slug Lead', email: 'slug@x.com', company: 'SlugCo' });
    expect(res.status).toBe(202);
    expect(res.body).toEqual({success:true});
    expect(h.fake.get('leads').find((r:any)=>r.email==='slug@x.com').organization_id).toBe(ORG_B);
  });

  it('rejects a missing organization identifier', async () => {
    const res = await request(app).post('/api/public/leads')
      .send({ full_name: 'X', email: 'x@x.com', company: 'C' });
    expect(res.status).toBe(400);
  });

  it('rejects invalid email and malformed payload', async () => {
    const badEmail = await request(app).post('/api/public/leads')
      .send({ ...validPayload, email: 'bad' });
    expect(badEmail.status).toBe(400);
    const invalidJson = await request(app).post('/api/public/leads').set('Content-Type', 'application/json').send('{not json');
    expect(invalidJson.status).toBe(400);
    expect(invalidJson.body.error.code).toBe('INVALID_JSON');
  });

  it('enforces a body size limit (413) on oversized payloads', async () => {
    const huge = { ...validPayload, message: 'x'.repeat(200_000) };
    const res = await request(app).post('/api/public/leads').send(huge);
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('honeypot trap: filled honeypot -> 202 and no lead persisted', async () => {
    const before = h.fake.get('leads').length;
    const res = await request(app).post('/api/public/leads')
      .send({ ...validPayload, email: 'bot@x.com', website: 'http://spam' });
    expect(res.status).toBe(202);
    expect(res.body).toEqual({success:true});
    expect(h.fake.get('leads').length).toBe(before);
  });

  it('idempotent duplicate (org+email within 24h) does not reveal the existing record or create another lead', async () => {
    const first = await request(app).post('/api/public/leads').send(validPayload);
    expect(first.status).toBe(202);
    const before = h.fake.get('leads').length;
    const second = await request(app).post('/api/public/leads').send({ ...validPayload, email: 'web@x.com' });
    expect(second.status).toBe(first.status);
    expect(second.body).toEqual(first.body);
    expect(second.body).toEqual({success:true});
    expect(h.fake.get('leads').length).toBe(before);
  });

  it('public cannot assign users, set AI qualification, or choose status (strict)', async () => {
    const withAssignee = await request(app).post('/api/public/leads')
      .send({ ...validPayload, email: 'p1@x.com', assigned_to: USER_A });
    expect(withAssignee.status).toBe(400);
    const withAI = await request(app).post('/api/public/leads')
      .send({ ...validPayload, email: 'p2@x.com', ai_score: 100, ai_score_tier: 'Hot' });
    expect(withAI.status).toBe(400);
    const withStatus = await request(app).post('/api/public/leads')
      .send({ ...validPayload, email: 'p3@x.com', status: 'Converted' });
    expect(withStatus.status).toBe(400);
  });

  it('does not expose internal notes or existing leads via the public surface', async () => {
    const notes = await request(app).get('/api/public/leads');
    expect(notes.status).toBe(404);
    const noteRead = await request(app).get(`/api/public/leads/${L1}/notes`);
    expect(noteRead.status).toBe(404);
  });

  it('sweeps expired IP entries on a subsequent request',async()=>{
    const clock=vi.spyOn(Date,'now');
    const removed=vi.spyOn(Map.prototype,'delete');
    try {
      const t=Date.now();
      await request(app).post('/api/public/leads').send({...validPayload,website:'trap'}).expect(202);
      clock.mockReturnValue(t+61000);
      await request(app).post('/api/public/leads').send({...validPayload,website:'trap'}).expect(202);
      expect(removed.mock.calls.some(([key])=>String(key).includes('127.0.0.1'))).toBe(true);
    } finally {clock.mockRestore();removed.mockRestore();}
  });

  it('rate limits submissions per IP (11th request -> 429)', async () => {
    resetRateLimits();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const res = await request(app).post('/api/public/leads')
        .send({ organization_id: ORG_A, full_name: `RL ${i}`, email: `rl${i}@x.com`, company: 'RL' });
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 202)).toBe(true);
    expect(statuses[10]).toBe(429);
    const last = await request(app).post('/api/public/leads').send(validPayload);
    expect(last.status).toBe(429);
    expect(last.body.error.code).toBe('RATE_LIMITED');
    expect(last.headers['retry-after']).toBeDefined();
  });
});

// ===========================================================================
// Error responses do not leak internal details
// ===========================================================================
describe('Error responses are sanitized', () => {
  it('malformed JSON returns INVALID_JSON without stack/internal details', async () => {
    const res = await request(app).patch(`/api/leads/${ORG_A}/${L1}`)
      .set(await as(USER_A)).set('Content-Type', 'application/json').send('{bad json');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
    expect(JSON.stringify(res.body)).not.toContain('at Object.');
    expect(JSON.stringify(res.body)).not.toContain('node_modules');
  });
  it('invalid UUID path params return 400 validation without leakage', async () => {
    const res = await request(app).get(`/api/leads/not-a-uuid/not-a-uuid`).set(await as(USER_A));
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});

describe('Workspace wire contracts', () => {
  it('returns normalized organizations, paginates and excludes other workspaces', async () => {
    const auth = await as(USER_A);
    const created = await request(app).post('/api/orgs').set(auth).send({name:'New org',slug:'new-org'}).expect(201);
    CreateOrganizationResponseSchema.parse(created.body);
    const detail = await request(app).get('/api/orgs/'+ORG_A).set(auth).expect(200);
    OrganizationResponseSchema.parse(detail.body);
    const ids = [];
    for (const offset of [0,1]) {
      const res = await request(app).get('/api/orgs').set(auth).query({offset,limit:1}).expect(200);
      const page = OrganizationListResponseSchema.parse(res.body);
      expect(page).toHaveLength(1);
      ids.push(page[0]?.id);
    }
    expect(ids.sort()).toEqual([ORG_A,created.body.id].sort());
    await request(app).get('/api/orgs?limit=101').set(auth).expect(400);
  });
  it('maps memberships without disclosing account email', async () => {
    h.fake.get('organization_members').forEach((m:any)=>{m.id=crypto.randomUUID();});
    const res = await request(app).get('/api/orgs/'+ORG_A+'/members').set(await as(USER_A)).expect(200);
    const {data: members, pagination} = MemberListResponseSchema.parse(res.body);
    expect(pagination.total).toBe(3);
    const path='/api/orgs/'+ORG_A+'/members';
    const self=await request(app).get(path+'/me').set(await as(USER_C)).expect(200);
    expect(self.body.data.map((m:any)=>m.userId)).toEqual([USER_C]);
    await request(app).get(path+'/me').set(await as(USER_D)).expect(403);
    const lookup=await request(app).get(path+'?userIds='+USER_B+','+USER_D).set(await as(USER_A)).expect(200);
    expect(lookup.body.data.map((m:any)=>m.userId)).toEqual([USER_B]);
    await request(app).get(path+'?userIds=bad').set(await as(USER_A)).expect(400);
    const page = await request(app).get('/api/orgs/'+ORG_A+'/members?limit=1&offset=1').set(await as(USER_A)).expect(200);
    expect(MemberListResponseSchema.parse(page.body)).toEqual({
      data: [members[1]], pagination: {total:3, limit:1, offset:1, hasMore:true},
    });
    expect(members).toHaveLength(3);
    expect(members.every(m=>m.organizationId===ORG_A && m.user?.id===m.userId && !m.user?.email)).toBe(true);
  });
});
