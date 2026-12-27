import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import request from 'supertest';
import { SignJWT } from 'jose';

const h = vi.hoisted(() => ({ fake: null as any }));

vi.mock('../src/db/supabase.js', () => ({ getSupabaseAdmin: () => h.fake }));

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

async function signToken(sub: string) {
  return new SignJWT({})
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(sub)
    .setIssuer(ISSUER)
    .setAudience('authenticated')
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(JWT_SECRET);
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
  for (const u of [USER_A, USER_B, USER_D, sales]) TOKENS[u] = await signToken(u);
});
beforeEach(() => {
  h.fake = new FakeSupabase();
  h.fake.seed(
    'organizations',
    { id: ORG_A, name: 'Org A', slug: 'org-a', created_at: now, updated_at: now },
    { id: ORG_B, name: 'Org B', slug: 'org-b', created_at: now, updated_at: now },
  );
  h.fake.seed(
    'organization_members',
    {
      id: 'm1',
      organization_id: ORG_A,
      user_id: USER_A,
      role: 'Owner',
      joined_at: now,
      created_at: now,
      updated_at: now,
    },
    {
      id: 'm2',
      organization_id: ORG_A,
      user_id: USER_B,
      role: 'Admin',
      joined_at: now,
      created_at: now,
      updated_at: now,
    },
    {
      id: 'm4',
      organization_id: ORG_B,
      user_id: USER_D,
      role: 'Owner',
      joined_at: now,
      created_at: now,
      updated_at: now,
    },
  );
  h.fake.seed('organization_members', {
    id: 'm3',
    organization_id: ORG_A,
    user_id: sales,
    role: 'Sales Representative',
    joined_at: now,
  });
  resetRateLimits();
});
afterAll(() => {
  vi.unstubAllGlobals();
});
const sales = '33333333-3333-4333-8333-333333333333';
const base = '/api/automations/' + ORG_A;
const approvalId = 'aaaaaaaa-0001-4000-8000-000000000001';
const executionId = 'bbbbbbbb-0001-4000-8000-000000000001';
describe('Native delivery API', () => {
  it('queues without sending and binds the actor to the JWT', async () => {
    const rpc = vi.spyOn(h.fake, 'rpc').mockResolvedValue({
      data: { executionId, status: 'pending', replayed: false },
      error: null,
    });
    const scheduledAt = '2030-06-12T12:00:00+05:45';
    const result = await request(app)
      .post(base + '/execute')
      .set(as(USER_A))
      .send({ approvalId, scheduledAt, timeZone: 'Asia/Kathmandu' });
    expect(result.status).toBe(202);
    expect(rpc).toHaveBeenCalledWith('queue_delivery', {
      p_actor: USER_A,
      p_org: ORG_A,
      p_approval: approvalId,
      p_due: scheduledAt,
      p_zone: 'Asia/Kathmandu',
      p_key: null,
    });
  });
  it('rejects overrides and unzoned schedules', async () => {
    for (const extra of [
      { recipient: 'other@example.org' },
      { scheduledAt: '2030-01-01T00:00:00' },
      { timeZone: 'Invalid/Zone' },
      { scheduledAt: '2030-06-12T12:00:00+05:45', timeZone: 'America/New_York' },
      { channel: 'whatsapp' },
    ]) {
      await request(app)
        .post(base + '/execute')
        .set(as(USER_A))
        .send({ approvalId, ...extra })
        .expect(400);
    }
  });
  it('requires authentication and org membership', async () => {
    await request(app)
      .get(base + '/stats')
      .expect(401);
    await request(app)
      .get(base + '/stats')
      .set(as(USER_D))
      .expect(403);
    await request(app)
      .post(base + '/execute')
      .set(as(USER_D))
      .send({ approvalId })
      .expect(403);
  });
  it('forbids sales members from mutating deliveries', async () => {
    await request(app)
      .post(base + '/execute')
      .set(as(sales))
      .send({ approvalId })
      .expect(403);
    for (const action of ['retry', 'cancel']) {
      await request(app)
        .post(base + '/' + executionId + '/' + action)
        .set(as(sales))
        .send({})
        .expect(403);
    }
  });
  it('accepts admin cancellation and surfaces retry conflicts', async () => {
    const rpc = vi
      .spyOn(h.fake, 'rpc')
      .mockResolvedValueOnce({ data: { executionId, status: 'cancelled' }, error: null })
      .mockResolvedValueOnce({ data: { error: 'ineligible' }, error: null });
    await request(app)
      .post(base + '/' + executionId + '/cancel')
      .set(as(USER_B))
      .send({})
      .expect(200);
    expect(rpc).toHaveBeenCalledWith('manage_delivery', {
      p_org: ORG_A,
      p_actor: USER_B,
      p_id: executionId,
      p_action: 'cancel',
    });
    await request(app)
      .post(base + '/' + executionId + '/retry')
      .set(as(USER_B))
      .send({})
      .expect(409);
  });
  it('does not expose cross-tenant attempts or lease tokens', async () => {
    h.fake.seed('automation_executions', {
      id: executionId,
      organization_id: ORG_B,
      claim_token: 'hidden',
    });
    await request(app)
      .get(base + '/executions/' + executionId)
      .set(as(USER_A))
      .expect(404);
    h.fake.seed('automation_executions', {
      id: executionId,
      organization_id: ORG_A,
      claim_token: 'hidden',
      attempts: [],
    });
    const result = await request(app)
      .get(base + '/executions/' + executionId)
      .set(as(USER_A))
      .expect(200);
    expect(result.body.execution.attempts).toEqual([]);
    expect(result.text).not.toContain('hidden');
  });
});

it('restricts reconciliation and revocation to tenant admins', async () => {
  const path = base + '/' + executionId + '/reconcile';
  const body = { decision: 'accepted', evidenceRef: 'case-177' };
  await request(app).post(path).set(as(sales)).send(body).expect(403);
  await request(app).post(path).set(as(USER_D)).send(body).expect(403);
  await request(app)
    .post('/api/approvals/' + ORG_A + '/' + approvalId + '/revoke')
    .set(as(sales))
    .send({})
    .expect(403);
  await request(app)
    .post(path)
    .set(as(USER_A))
    .send({ ...body, evidenceRef: '' })
    .expect(400);
  const rpc = vi
    .spyOn(h.fake, 'rpc')
    .mockResolvedValue({ data: { executionId, status: 'uncertain' }, error: null });
  await request(app).post(path).set(as(USER_A)).send(body).expect(200);
  expect(rpc).toHaveBeenCalledWith('reconcile_delivery', {
    p_org: ORG_A,
    p_actor: USER_A,
    p_id: executionId,
    p_decision: 'accepted',
    p_evidence: 'case-177',
  });
});
