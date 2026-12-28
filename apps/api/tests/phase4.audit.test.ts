/* eslint-disable @typescript-eslint/no-explicit-any -- in-memory fake + per-test fixtures are intentionally dynamic. */
/**
 * Phase 4 MOCKED HTTP/API integration tests (AI qualification, message drafts,
 * human approval engine).
 *
 * Exercises the REAL Express routes, JWT auth, RBAC membership, Zod validation,
 * the real qualification/message/approval services, and the error handler — with
 * the Supabase data layer replaced by an in-memory fake and the LLM provider
 * replaced by a deterministic stub (MOCKED tests). Real-Postgres coverage lives
 * in src/tests/phase4-db-verification.ts (pg). Actual Supabase REST/PostgREST is
 * not available locally and is reported as unverified.
 *
 * Approval semantics under test: approve authorizes FUTURE execution (Phase 5)
 * and does NOT send; rejected/approved states are terminal; editing re-syncs the
 * approval content hash; stale approvals are rejected.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import request from 'supertest';
import { SignJWT } from 'jose';

const h = vi.hoisted(() => ({
  fake: null as any,
  aiMode: 'success' as 'success' | 'fail' | 'noconfig',
  aiOutput: null as any,
  aiCalls: 0, lastPrompt: '',
}));

vi.mock('../src/db/supabase.js', () => ({ getSupabaseAdmin: () => h.fake }));

vi.mock('../src/services/ai/index.js', async (importOriginal) => {
  const actual: any = await importOriginal();
  return {
    ...actual,
    getAiProvider: () => {
      if (h.aiMode === 'noconfig') throw new actual.AIConfigurationError('AI is not configured (test)');
      if (h.aiMode === 'fail') throw new actual.AIBusinessError('upstream boom (test)', true);
      return {
        name: 'mock',
        model: 'mock-model',
        generateStructured: async ({ outputSchema, userPrompt }: any) => {
          h.lastPrompt = userPrompt;
          h.aiCalls += 1;
          const shape = outputSchema?.shape ?? {};
          if ('score' in shape) {
            return h.aiOutput ?? {
              score: 85, customerIntent: 'Buy', summary: 'Strong fit.',
              reasoning: 'R', positiveSignals: ['p'], concerns: [], recommendedNextAction: 'Call',
            };
          }
          return h.aiOutput ?? { subject: 'Re: your enquiry', body: 'Thanks for reaching out.' };
        },
      };
    },
  };
});

import { ApprovalListResponseSchema, QualificationResponseSchema, LeadListResponseSchema, LeadDetailResponseSchema, ScoreBreakdownSchema } from '@ai-leadflow/shared';
import { FakeSupabase } from './fake-supabase.js';
import { createApp } from '../src/app.js';
import { resetRateLimits } from '../src/middleware/rateLimit.js';

const JWT_SECRET = new TextEncoder().encode('test-jwt-secret-for-phase4-integration-only!');
const SUPABASE_URL = 'https://test.supabase.co';
const ISSUER = `${SUPABASE_URL}/auth/v1`;

const ORG_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORG_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const USER_A = '11111111-1111-4111-8111-111111111111'; // Owner ORG_A (creator)
const USER_B = '22222222-2222-4222-8222-222222222222'; // Admin ORG_A
const USER_C = '33333333-3333-4333-8333-333333333333'; // Sales Rep ORG_A (assigned L1)
const USER_D = '44444444-4444-4444-8444-444444444444'; // Owner ORG_B
const L1 = 'aaaaaaaa-0001-4000-8000-000000000001'; // ORG_A, assigned USER_C
const L2 = 'aaaaaaaa-0002-4000-8000-000000000002'; // ORG_A, unassigned
const L3 = 'bbbbbbbb-0003-4000-8000-000000000003'; // ORG_B

const now = new Date().toISOString();

function leadRow(id: string, organizationId: string, fullName: string, email: string, opts: any = {}) {
  return {
    id, organization_id: organizationId, full_name: fullName, email, phone: opts.phone ?? null,
    company: opts.company ?? 'ACME', lead_source: opts.lead_source ?? 'Website',
    interested_service: opts.interested_service ?? null, enquiry_message: opts.enquiry_message ?? null,
    assigned_to: opts.assigned_to ?? null, status: opts.status ?? 'New',
    priority: opts.priority ?? 'Normal', ai_score: null, ai_score_tier: null,
    is_archived: false, created_at: now, updated_at: now,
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
    leadRow(L1, ORG_A, 'Alice Smith', 'alice@x.com', { assigned_to: USER_C, enquiry_message: 'Interested in your service' }),
    leadRow(L2, ORG_A, 'Bob Jones', 'bob@x.com', { enquiry_message: 'Want a demo' }),
    leadRow(L3, ORG_B, 'Carol White', 'carol@x.com', { enquiry_message: 'From another org' }),
  );
  fake.seed('lead_activities',
    { id: 'act1', organization_id: ORG_A, lead_id: L1, activity_type: 'created', description: 'Lead created', metadata: null, created_by: USER_A, created_at: now });
}

async function signToken(sub: string, email?: string) {
  const payload: any = { email };
  return new SignJWT(payload).setProtectedHeader({ alg: 'HS256' }).setSubject(sub)
    .setIssuer(ISSUER).setAudience('authenticated').setIssuedAt().setExpirationTime('1h').sign(JWT_SECRET);
}
const TOKENS: Record<string, Record<string, string>> = {};
const as = (sub: string) => TOKENS[sub];

let app: ReturnType<typeof createApp>;

beforeAll(async () => {
  process.env.SUPABASE_URL = SUPABASE_URL;
  process.env.SUPABASE_JWT_SECRET = 'test-jwt-secret-for-phase4-integration-only!';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role';
  process.env.NODE_ENV = 'test';
  process.env.CORS_ORIGIN = 'http://localhost:5173';
  app = createApp();
  for (const u of [USER_A, USER_B, USER_C, USER_D]) TOKENS[u] = { Authorization: `Bearer ${await signToken(u)}` };
});
beforeEach(() => {
  h.fake = new FakeSupabase();
  h.aiMode = 'success';
  h.aiOutput = null;
  h.aiCalls = 0; h.lastPrompt = '';
  seedDefault(h.fake);
  resetRateLimits();
});
afterAll(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_JWT_SECRET;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const qualify = (org: string, lead: string, user: string, body?: any) =>
  request(app).post(`/api/leads/${org}/${lead}/qualify`).set(as(user)).send(body ?? {});
const generateMessage = (org: string, lead: string, user: string, body: any) =>
  request(app).post(`/api/leads/${org}/${lead}/messages`).set(as(user)).send(body);
const regenerate = (org: string, lead: string, msgId: string, user: string, body?: any) =>
  request(app).post(`/api/leads/${org}/${lead}/messages/${msgId}/regenerate`).set(as(user)).send(body ?? {});
const listApprovals = (org: string, user: string, query = '') =>
  request(app).get(`/api/approvals/${org}${query}`).set(as(user));
const getApproval = (org: string, id: string, user: string) =>
  request(app).get(`/api/approvals/${org}/${id}`).set(as(user));
const editApproval = (org: string, id: string, user: string, body: any) =>
  request(app).patch(`/api/approvals/${org}/${id}`).set(as(user)).send({expectedVersion:currentVersion(id),...body});
function currentVersion(id:string) {
  const approval=h.fake.get('approval_queue').find((r:any)=>r.id===id);
  return h.fake.get('follow_up_messages').find((m:any)=>m.id===approval?.message_id)?.review_version;
}
const approveApproval = (org: string, id: string, user: string, body?: any) =>
  request(app).post(`/api/approvals/${org}/${id}/approve`).set(as(user)).send({expectedVersion:currentVersion(id),...body});
const rejectApproval = (org: string, id: string, user: string, body?: any) =>
  request(app).post(`/api/approvals/${org}/${id}/reject`).set(as(user)).send({expectedVersion:currentVersion(id),...body});


// ---------------------------------------------------------------------------
// Qualification
// ---------------------------------------------------------------------------
describe('POST /api/leads/:orgId/:leadId/qualify', () => {
  it('reads the current draft context in one tenant-scoped request', async () => {
    await qualify(ORG_A, L2, USER_A, {}).expect(200);
    const calls = vi.spyOn(h.fake, 'from');
    await generateMessage(ORG_A, L2, USER_A, { messageType: 'Follow-up', channel: 'email' }).expect(200);
    expect(h.lastPrompt).toContain('Strong fit.');
    expect(calls.mock.calls.filter(([table]) =>
      ['leads','lead_qualifications','organizations'].includes(String(table)))).toEqual([['leads']]);
    calls.mockRestore();
  });

  it('excludes a mismatched tenant from prompts, cache hits and upsert targets', async () => {
    await qualify(ORG_A, L2, USER_A, {}).expect(200);
    const foreign = h.fake.get('lead_qualifications').find((row: any) => row.lead_id === L2)!;
    foreign.organization_id = ORG_B;
    foreign.qualification_summary = 'PRIVATE_B';
    await generateMessage(ORG_A, L2, USER_A, { messageType: 'Initial response', channel: 'email' }).expect(200);
    expect(h.lastPrompt.length).toBeGreaterThan(0);
    expect(h.lastPrompt).not.toContain('PRIVATE_B');
    const result = await qualify(ORG_A, L2, USER_A, {}).expect(200);
    expect(result.body.requalified).toBe(true);
    expect(h.fake.get('lead_qualifications')).toEqual(expect.arrayContaining([
      expect.objectContaining({ organization_id: ORG_B, qualification_summary: 'PRIVATE_B' }),
      expect.objectContaining({ organization_id: ORG_A, lead_id: L2 }),
    ]));
  });

  it('qualifies a lead (score/tier consistent, lead status unchanged, activity logged)', async () => {
    const res = await qualify(ORG_A, L2, USER_A, {});
    expect(res.status).toBe(200);
    QualificationResponseSchema.parse(res.body);
    expect(res.body.aiScore).toBe(85);
    expect(res.body.aiScoreTier).toBe('Hot'); // derived from score (80-100)
    expect(res.body.status).toBe('completed');
    expect(res.body.provider).toBe('mock');
    expect(res.body.model).toBe('mock-model');
    expect(res.body.requalified).toBe(true);
    // lead lifecycle status NOT changed by qualification
    const lead = h.fake.get('leads').find((r: any) => r.id === L2);
    expect(lead.status).toBe('New');
    expect(lead.ai_score).toBeNull(); // source of truth is lead_qualifications, not legacy fields
    // activity logged
    const acts = h.fake.get('lead_activities').filter((a: any) => a.lead_id === L2 && a.activity_type === 'qualification');
    expect(acts.length).toBeGreaterThanOrEqual(1);
  });

  it('is idempotent: second qualify with unchanged input returns existing without re-calling AI', async () => {
    await qualify(ORG_A, L2, USER_A, {});
    const callsAfterFirst = h.aiCalls;
    const res = await qualify(ORG_A, L2, USER_A, {});
    expect(res.status).toBe(200);
    expect(res.body.requalified).toBe(false);
    expect(res.body.aiScore).toBe(85);
    expect(h.aiCalls).toBe(callsAfterFirst); // no new AI call
    // single qualification row (upsert, one current)
    expect(h.fake.get('lead_qualifications').filter((r: any) => r.lead_id === L2).length).toBe(1);
  });

  it('requalifies when relevant lead info changes (no force) and with force', async () => {
    await qualify(ORG_A, L2, USER_A, {});
    // change enquiry via the lead update endpoint, then re-qualify (fingerprint changed)
    await request(app).patch(`/api/leads/${ORG_A}/${L2}`).set(as(USER_A))
      .send({ expectedUpdatedAt:h.fake.get('leads').find((l:any)=>l.id===L2).updated_at,  enquiry_message: 'Now looking for enterprise plan' });
    const changed = await qualify(ORG_A, L2, USER_A, {});
    expect(changed.status).toBe(200);
    expect(changed.body.requalified).toBe(true);
    expect(changed.body.aiScore).toBe(85); // still mock output, but re-run happened
    // force re-qualify even with identical input
    h.aiCalls = 0;
    const forced = await qualify(ORG_A, L2, USER_A, { force: true });
    expect(forced.body.requalified).toBe(true);
    expect(h.aiCalls).toBe(1);
    expect(h.fake.get('lead_qualifications').filter((r: any) => r.lead_id === L2).length).toBe(1);
  });

  it('fails gracefully (502) and leaves the lead intact when the provider errors', async () => {
    h.aiMode = 'fail';
    const res = await qualify(ORG_A, L2, USER_A, {});
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe('AI_UNAVAILABLE');
    // lead untouched (no fabricated result)
    const lead = h.fake.get('leads').find((r: any) => r.id === L2);
    expect(lead.status).toBe('New');
    expect(lead.ai_score).toBeNull();
    // no qualification row written
    expect(h.fake.get('lead_qualifications').filter((r: any) => r.lead_id === L2).length).toBe(0);
    // failure logged
    const fails = h.fake.get('lead_activities').filter((a: any) => a.lead_id === L2 && a.activity_type === 'qualification' && a.metadata?.status === 'failed');
    expect(fails.length).toBeGreaterThanOrEqual(1);
  });

  it('returns 503 when AI is not configured', async () => {
    h.aiMode = 'noconfig';
    const res = await qualify(ORG_A, L2, USER_A, {});
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('AI_NOT_CONFIGURED');
    expect(h.fake.get('lead_qualifications').filter((r: any) => r.lead_id === L2).length).toBe(0);
  });

  it('returns 404 for a nonexistent lead and 403 for a non-member', async () => {
    const nf = await qualify(ORG_A, 'ffffffff-0000-4000-8000-000000000000', USER_A, {});
    expect(nf.status).toBe(404);
    const cross = await qualify(ORG_B, L3, USER_A, {}); // USER_A not in ORG_B
    expect(cross.status).toBe(403);
  });

  it('returns 400 for a malformed orgId/leadId', async () => {
    const res = await qualify('bad-org-id', L2, USER_A, {});
    expect(res.status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
// Message generation + regeneration
// ---------------------------------------------------------------------------
describe('POST /api/leads/:orgId/:leadId/messages (generate draft)', () => {
  it('creates a pending draft + pending approval with a content hash and logs activities', async () => {
    const res = await generateMessage(ORG_A, L2, USER_A, { messageType: 'Initial response', channel: 'email' });
    expect(res.status).toBe(200);
    expect(res.body.message.status).toBe('pending');
    expect(res.body.message.generatedByAi).toBe(true);
    expect(res.body.message.subject).toBe('Re: your enquiry');
    expect(res.body.approval.status).toBe('pending');
    expect(res.body.approval.messageId).toBe(res.body.message.id);
    // approval content hash is set server-side (not exposed in the response envelope)
    const appr = h.fake.get('approval_queue').find((r: any) => r.id === res.body.approval.id);
    expect(appr.content_hash).toBeTruthy();
    // activities
    const types = h.fake.get('lead_activities').filter((a: any) => a.lead_id === L2).map((a: any) => a.activity_type);
    expect(types).toContain('message_generated');
    expect(types).toContain('approval_requested');
  });

  it('whatsapp channel yields a subjectless short message', async () => {
    const res = await generateMessage(ORG_A, L2, USER_A, { messageType: 'Follow-up', channel: 'whatsapp' });
    expect(res.status).toBe(200);
    expect(res.body.message.subject).toBeNull();
    expect(res.body.message.body.length).toBeGreaterThan(0);
    expect(res.body.channel).toBe('whatsapp');
  });

  it('returns 400 for an invalid messageType', async () => {
    const res = await generateMessage(ORG_A, L2, USER_A, { messageType: 'Not a type' });
    expect(res.status).toBe(400);
  });

  it('regenerate creates a NEW draft+approval and preserves the prior approved record', async () => {
    const first = await generateMessage(ORG_A, L2, USER_A, { messageType: 'Initial response', channel: 'email' });
    // approve the first (so it is a prior approved record)
    const ap = await approveApproval(ORG_A, first.body.approval.id, USER_A, {});
    expect(ap.status).toBe(200);
    expect(ap.body.message.status).toBe('approved');

    // regenerate a new draft from the approved message
    const regen = await regenerate(ORG_A, L2, first.body.message.id, USER_A, {});
    expect(regen.status).toBe(200);
    expect(regen.body.message.id).not.toBe(first.body.message.id);
    expect(regen.body.approval.status).toBe('pending');
    // prior approved message/approval preserved (not destroyed)
    const msgs = h.fake.get('follow_up_messages').filter((r: any) => r.lead_id === L2);
    expect(msgs.filter((r: any) => r.id === first.body.message.id).length).toBe(1);
    expect(msgs.find((r: any) => r.id === first.body.message.id).status).toBe('approved');
  });
});

// ---------------------------------------------------------------------------
// Approval queue: list / detail
// ---------------------------------------------------------------------------
describe('GET /api/approvals/:orgId', () => {
  it('lists pending approvals with lead + draft attached and pagination', async () => {
    await generateMessage(ORG_A, L2, USER_A, { messageType: 'Initial response', channel: 'email' });
    await generateMessage(ORG_A, L1, USER_A, { messageType: 'Follow-up', channel: 'email' });
    const res = await listApprovals(ORG_A, USER_A, '?status=pending&page=1&pageSize=10');
    expect(res.status).toBe(200);
    expect(res.body.pagination.total).toBe(2);
    expect(res.body.items.length).toBe(2);
    const { items } = ApprovalListResponseSchema.parse(res.body);
    for (const { approval, lead, message } of items) {
      expect(message).not.toHaveProperty('body');
      expect(message).not.toHaveProperty('reviewVersion');
      expect(message.organizationId).toBe(ORG_A);
      expect(message.leadId).toBe(lead.id);
      expect(message.leadId).toBe(approval.leadId);
      expect(message.id).toBe(approval.messageId);
    }
    // pagination
    const p1 = await listApprovals(ORG_A, USER_A, '?page=1&pageSize=1');
    ApprovalListResponseSchema.parse(p1.body);
    expect(p1.body.pagination.total).toBe(2);
    expect(p1.body.items.length).toBe(1);
    expect(p1.body.pagination.hasMore).toBe(true);
  });

  it('returns a schema-valid empty approval page', async () => {
    const res = await listApprovals(ORG_A, USER_A, '?status=pending').expect(200);
    const page = ApprovalListResponseSchema.parse(res.body);
    expect(page.items).toEqual([]);
    expect(page.pagination.total).toBe(0);
  });

  it('filters by status and returns 400 for an invalid status/sort', async () => {
    await generateMessage(ORG_A, L2, USER_A, { messageType: 'Initial response' });
    await generateMessage(ORG_A, L1, USER_A, { messageType: 'Follow-up' });
    const pending = await listApprovals(ORG_A, USER_A, '?status=pending');
    expect(pending.body.pagination.total).toBe(2);
    const badStatus = await listApprovals(ORG_A, USER_A, '?status=bogus');
    expect(badStatus.status).toBe(400);
    const badSort = await listApprovals(ORG_A, USER_A, '?sortBy=bogus');
    expect(badSort.status).toBe(400);
  });

  it('returns 403 for a non-member listing another org', async () => {
    const res = await listApprovals(ORG_B, USER_A, '');
    expect(res.status).toBe(403);
  });
});

describe('GET /api/approvals/:orgId/:approvalId', () => {
  it('returns detail with lead, message and (empty initially) history', async () => {
    const gen = await generateMessage(ORG_A, L2, USER_A, { messageType: 'Initial response' });
    const res = await getApproval(ORG_A, gen.body.approval.id, USER_A);
    expect(res.status).toBe(200);
    expect(res.body.approval.id).toBe(gen.body.approval.id);
    expect(res.body.lead.id).toBe(L2);
    expect(res.body.message.id).toBe(gen.body.message.id);
    expect(res.body.history).toEqual([]);
  });

  it('returns 404 for a cross-org or nonexistent approval', async () => {
    const gen = await generateMessage(ORG_A, L2, USER_A, { messageType: 'Initial response' });
    const cross = await getApproval(ORG_B, gen.body.approval.id, USER_D); // ORG_B user, ORG_A approval
    expect(cross.status).toBe(404);
    const nf = await getApproval(ORG_A, 'ffffffff-0000-4000-8000-000000000000', USER_A);
    expect(nf.status).toBe(404);
  });
});

// ---------------------------------------------------------------------------
// Approval engine: approve / reject / edit / stale
// ---------------------------------------------------------------------------
describe('POST /api/approvals/:orgId/:approvalId/approve', () => {
  it('Admin approves: status approved, reviewed_by/at set, history row, NO send/execution', async () => {
    const gen = await generateMessage(ORG_A, L2, USER_A, { messageType: 'Initial response' });
    const res = await approveApproval(ORG_A, gen.body.approval.id, USER_B, { notes: 'looks good' });
    expect(res.status).toBe(200);
    expect(res.body.approval.status).toBe('approved');
    expect(res.body.approval.reviewedBy).toBe(USER_B);
    expect(res.body.approval.reviewNotes).toBe('looks good');
    expect(res.body.message.status).toBe('approved');
    // history: pending -> approved
    expect(res.body.history ?? []).toEqual([]); // action response doesn't include history; check via detail below
    const detail = await getApproval(ORG_A, gen.body.approval.id, USER_A);
    expect(detail.body.history.length).toBe(1);
    expect(detail.body.history[0].newStatus).toBe('approved');
    expect(detail.body.history[0].changedBy).toBe(USER_B);
    // NO send/execution: message/approval are 'approved', not 'executed'; no automation rows
    expect(res.body.message.status).not.toBe('executed');
    expect(res.body.approval.status).not.toBe('executed');
    expect(h.fake.get('automation_executions' as any).length ?? 0).toBe(0);
  });

  it('Sales Rep cannot approve (403)', async () => {
    const gen = await generateMessage(ORG_A, L2, USER_A, { messageType: 'Initial response' });
    const res = await approveApproval(ORG_A, gen.body.approval.id, USER_C, {});
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('approving an already-approved approval returns 409', async () => {
    const gen = await generateMessage(ORG_A, L2, USER_A, { messageType: 'Initial response' });
    await approveApproval(ORG_A, gen.body.approval.id, USER_A, {});
    const res = await approveApproval(ORG_A, gen.body.approval.id, USER_A, {});
    expect(res.status).toBe(409);
  });

  it('rejects a stale approval (content changed after review) with 409', async () => {
    const gen = await generateMessage(ORG_A, L2, USER_A, { messageType: 'Initial response' });
    // out-of-band change to the draft without re-syncing the approval hash
    const msg = h.fake.get('follow_up_messages').find((r: any) => r.id === gen.body.message.id);
    msg.body = 'Tampered body';
    const res = await approveApproval(ORG_A, gen.body.approval.id, USER_A, {});
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/stale/i);
  });

  it('returns 404 for a cross-org approval', async () => {
    const gen = await generateMessage(ORG_A, L2, USER_A, { messageType: 'Initial response' });
    const res = await approveApproval(ORG_B, gen.body.approval.id, USER_D, {});
    expect(res.status).toBe(404);
  });
});

describe('POST /api/approvals/:orgId/:approvalId/reject', () => {
  it('Sales Rep can reject: status rejected, reason recorded, history pending->rejected', async () => {
    const gen = await generateMessage(ORG_A, L2, USER_A, { messageType: 'Initial response' });
    const res = await rejectApproval(ORG_A, gen.body.approval.id, USER_C, { reason: 'Not relevant' });
    expect(res.status).toBe(200);
    expect(res.body.approval.status).toBe('rejected');
    expect(res.body.approval.reviewedBy).toBe(USER_C);
    expect(res.body.approval.reviewNotes).toBe('Not relevant');
    expect(res.body.message.status).toBe('rejected');
    const detail = await getApproval(ORG_A, gen.body.approval.id, USER_A);
    expect(detail.body.history[0].newStatus).toBe('rejected');
    expect(detail.body.history[0].changeNotes).toBe('Not relevant');
  });

  it('a rejected approval cannot be approved (409) and is not treated as approved', async () => {
    const gen = await generateMessage(ORG_A, L2, USER_A, { messageType: 'Initial response' });
    await rejectApproval(ORG_A, gen.body.approval.id, USER_C, { reason: 'no' });
    const res = await approveApproval(ORG_A, gen.body.approval.id, USER_A, {});
    expect(res.status).toBe(409);
    const detail = await getApproval(ORG_A, gen.body.approval.id, USER_A);
    expect(detail.body.approval.status).toBe('rejected');
  });
});

describe('PATCH /api/approvals/:orgId/:approvalId (edit before approval)', () => {
  it('Admin edits, re-syncs the hash, and the edited version can then be approved', async () => {
    const gen = await generateMessage(ORG_A, L2, USER_A, { messageType: 'Initial response' });
    const edit = await editApproval(ORG_A, gen.body.approval.id, USER_B, { body: 'Edited body for review' });
    expect(edit.status).toBe(200);
    expect(edit.body.message.body).toBe('Edited body for review');
    expect(edit.body.message.editedBy).toBe(USER_B);
    expect(edit.body.message.editedAt).toBeTruthy();
    // hash re-synced -> approve now succeeds
    const ap = await approveApproval(ORG_A, gen.body.approval.id, USER_A, {});
    expect(ap.status).toBe(200);
    expect(ap.body.message.body).toBe('Edited body for review');
  });

  it('non-authorized editor (Sales Rep, not creator/assignee) gets 403', async () => {
    const gen = await generateMessage(ORG_A, L2, USER_A, { messageType: 'Initial response' }); // L2 unassigned, creator USER_A
    const res = await editApproval(ORG_A, gen.body.approval.id, USER_C, { body: 'sneaky' });
    expect(res.status).toBe(403);
  });

  it('assigned Sales Rep CAN edit their own lead draft', async () => {
    const gen = await generateMessage(ORG_A, L1, USER_A, { messageType: 'Initial response' }); // L1 assigned USER_C
    const res = await editApproval(ORG_A, gen.body.approval.id, USER_C, { body: 'rep edit' });
    expect(res.status).toBe(200);
    expect(res.body.message.body).toBe('rep edit');
  });

  it('editing an already-approved approval returns 409; empty body returns 400', async () => {
    const gen = await generateMessage(ORG_A, L2, USER_A, { messageType: 'Initial response' });
    await approveApproval(ORG_A, gen.body.approval.id, USER_A, {});
    const afterApproved = await editApproval(ORG_A, gen.body.approval.id, USER_B, { body: 'too late' });
    expect(afterApproved.status).toBe(409);
    const gen2 = await generateMessage(ORG_A, L1, USER_A, { messageType: 'Follow-up' });
    const empty = await editApproval(ORG_A, gen2.body.approval.id, USER_B, { body: '' });
    expect(empty.status).toBe(400);
  });
});

// ---------------------------------------------------------------------------
// Concurrency (HTTP) & no-send guarantee
// ---------------------------------------------------------------------------
describe('concurrent approve (HTTP) & no-send guarantee', () => {
  it('concurrent approve: one 200 + one 409, single history row, message approved (no duplicate)', async () => {
    const gen = await generateMessage(ORG_A, L2, USER_A, { messageType: 'Initial response' });
    const aid = gen.body.approval.id;
    const [a, b] = await Promise.all([
      approveApproval(ORG_A, aid, USER_B, {}),
      approveApproval(ORG_A, aid, USER_B, {}),
    ]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const detail = await getApproval(ORG_A, aid, USER_A);
    expect(detail.body.history.length).toBe(1); // no duplicate history from concurrent approve
    expect(detail.body.approval.status).toBe('approved');
    expect(detail.body.message.status).toBe('approved'); // approval syncs the message
  });

  it('no-send: approve/edit/reject never dispatch; statuses are approved/rejected (not executed); no automation rows', async () => {
    const gen = await generateMessage(ORG_A, L2, USER_A, { messageType: 'Initial response' });
    await editApproval(ORG_A, gen.body.approval.id, USER_B, { body: 'edited no-send' });
    await approveApproval(ORG_A, gen.body.approval.id, USER_B, {});
    const detail = await getApproval(ORG_A, gen.body.approval.id, USER_A);
    expect(detail.body.message.status).toBe('approved');
    expect(detail.body.approval.status).toBe('approved');
    expect(detail.body.message.status).not.toBe('executed');
    expect(detail.body.approval.status).not.toBe('executed');
    expect(h.fake.get('automation_executions' as any)).toEqual([]); // no dispatch/execution artifact
    // rejection also never dispatches and stays non-executable
    const gen2 = await generateMessage(ORG_A, L1, USER_A, { messageType: 'Follow-up' });
    const rej = await rejectApproval(ORG_A, gen2.body.approval.id, USER_C, { reason: 'no' });
    expect(rej.status).toBe(200);
    expect(rej.body.message.status).toBe('rejected');
    expect(rej.body.approval.status).toBe('rejected');
    expect(h.fake.get('automation_executions' as any)).toEqual([]);
  });
});

describe('Review binding',()=>{
  it('rejects a missing or superseded review version',async()=>{
    const {body:{approval,message}}=await generateMessage(ORG_A,L2,USER_A,{messageType:'Follow-up'});
    await approveApproval(ORG_A,approval.id,USER_A,{expectedVersion:undefined}).expect(400);
    await editApproval(ORG_A,approval.id,USER_B,{body:'Second version'}).expect(200);
    for(const action of [editApproval,rejectApproval]){
      const fields=action===editApproval?{body:'Lost update'}:{reason:'obsolete'};
      await action(ORG_A,approval.id,USER_A,{...fields,expectedVersion:undefined}).expect(400);
      await action(ORG_A,approval.id,USER_A,{...fields,expectedVersion:message.reviewVersion}).expect(409);
    }
    await approveApproval(ORG_A,approval.id,USER_A,{expectedVersion:message.reviewVersion}).expect(409);
  });
  it('filters corrupt related tenant data in both list and detail',async()=>{
    const {body:{approval,message}}=await generateMessage(ORG_A,L2,USER_A,{messageType:'Follow-up'});
    h.fake.get('follow_up_messages').find((m:any)=>m.id===message.id).organization_id=ORG_B;
    h.fake.get('leads').find((l:any)=>l.id===L2).organization_id=ORG_B;
    h.fake.seed('approval_history',{approval_id:approval.id,organization_id:ORG_B});
    const detail=await getApproval(ORG_A,approval.id,USER_A);
    expect(detail.body).toMatchObject({lead:null,message:null,history:[]});
    const list=await listApprovals(ORG_A,USER_A);
    expect(list.body.items[0]).toMatchObject({lead:null,message:null});
  });
});
describe('Qualification read model',()=>{
  it('uses the completed qualification for every CRM read and leaves lifecycle unchanged',async()=>{
    await qualify(ORG_A,L2,USER_A,{}).expect(200);
    const root='/api/leads/'+ORG_A;
    const detail=await request(app).get(root+'/'+L2).set(as(USER_A)).expect(200);
    const row=LeadDetailResponseSchema.parse(detail.body);
    expect(row).toMatchObject({aiScore:85,aiScoreTier:'Hot',status:'New',qualification:{aiScore:85}});
    expect(row.qualification?.scoreBreakdown).toHaveProperty('positiveSignals');
    const list=await request(app).get(root+'?aiScoreTier=Hot&sortBy=ai_score&pageSize=1').set(as(USER_A)).expect(200);
    LeadListResponseSchema.parse(list.body);
    expect(list.body.pagination.total).toBe(1);
    expect(list.body.data[0]).toMatchObject({id:L2,aiScore:85});
    const changed=await request(app).patch(root+'/'+L2).set(as(USER_A)).send({ expectedUpdatedAt:h.fake.get('leads').find((l:any)=>l.id===L2).updated_at, priority:'High'}).expect(200);
    expect(changed.body.aiScore).toBe(85);
  });
  it('hides stale scores from lists, detail and AI message context',async()=>{
    await qualify(ORG_A,L2,USER_A,{}).expect(200);
    const root='/api/leads/'+ORG_A;
    const updated=await request(app).patch(root+'/'+L2).set(as(USER_A)).send({ expectedUpdatedAt:h.fake.get('leads').find((l:any)=>l.id===L2).updated_at, company:'Changed'}).expect(200);
    expect(updated.body.aiScore).toBeUndefined();
    const detail=await request(app).get(root+'/'+L2).set(as(USER_A)).expect(200);
    expect(LeadDetailResponseSchema.parse(detail.body)).toMatchObject({qualification:null,qualificationState:"stale"});
    const list=await request(app).get(root+'?aiScoreTier=Hot').set(as(USER_A)).expect(200);
    expect(LeadListResponseSchema.parse(list.body).data.some(l=>l.id===L2)).toBe(false);
    await generateMessage(ORG_A,L2,USER_A,{messageType:'Initial response',channel:'email'}).expect(200);
    expect(h.lastPrompt).not.toContain('Strong fit.');
  });
  it.each(['pending','failed'])('never nests a %s score in detail',async status=>{
    await qualify(ORG_A,L2,USER_A,{}).expect(200);
    h.fake.get('lead_qualifications')[0].status=status;
    const detail=await request(app).get('/api/leads/'+ORG_A+'/'+L2).set(as(USER_A)).expect(200);
    expect(LeadDetailResponseSchema.parse(detail.body)).toMatchObject({qualification:null,qualificationState:status});
    expect(detail.body.aiScore).toBeUndefined();
  });
  it('validates stored evidence identically on detail and cache reads',async()=>{
    await qualify(ORG_A,L2,USER_A,{}).expect(200);
    for (const evidence of [{intent:22},{positiveSignals:[22]},{positiveSignals:1,concerns:2,recommendedNextAction:3}]) {
      h.fake.get('lead_qualifications')[0].score_breakdown=evidence;
      const cached=await qualify(ORG_A,L2,USER_A,{}).expect(200);
      const detail=await request(app).get('/api/leads/'+ORG_A+'/'+L2).set(as(USER_A)).expect(200);
      const expected='intent' in evidence ? evidence : null;
      expect(QualificationResponseSchema.parse(cached.body).scoreBreakdown).toEqual(expected);
      expect(LeadDetailResponseSchema.parse(detail.body).qualification?.scoreBreakdown).toEqual(expected);
    }
    expect(h.aiCalls).toBe(1);
  });
  it('releases failed claims and preserves prior results on invalid provider data',async()=>{
    await qualify(ORG_A,L2,USER_A,{}).expect(200);
    h.aiOutput={score:200};
    await qualify(ORG_A,L2,USER_A,{force:true}).expect(502);
    expect((await qualify(ORG_A,L2,USER_A,{})).body.aiScore).toBe(85);
    h.aiOutput=null;
    await qualify(ORG_A,L2,USER_A,{force:true}).expect(200);
  });
  it.each(['positiveSignals','concerns','recommendedNextAction'])('reserves %s for structured evidence',key=>{
    expect(ScoreBreakdownSchema.safeParse({[key]:1}).success).toBe(false);
    expect(ScoreBreakdownSchema.safeParse({intent:25,[key]:1}).success).toBe(false);
  });
  it('accepts historical numeric evidence but rejects malformed signal arrays',()=>{
    expect(ScoreBreakdownSchema.safeParse({intent:25}).success).toBe(true);
    expect(ScoreBreakdownSchema.safeParse({positiveSignals:[22],concerns:[],recommendedNextAction:'call'}).success).toBe(false);
  });
});
