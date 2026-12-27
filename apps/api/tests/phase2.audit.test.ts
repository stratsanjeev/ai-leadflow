/* eslint-disable @typescript-eslint/no-explicit-any -- The mocked Supabase query
 * builder is intentionally dynamically-typed to mirror supabase-js's fluent chain. */
/**
 * Phase 2 MOCKED integration tests (HTTP-level, with a mocked Supabase client).
 *
 * These exercise the REAL Express routes, auth/JWT middleware, RBAC middleware,
 * Zod validation and central error handling, with the Supabase (service-role)
 * data layer replaced by a controlled fake. They are DISTINCT from the real
 * PostgreSQL integration suite (src/tests/db-verification.ts, run via
 * `npm run test:db-verification`), which uses the actual local schema.
 *
 * Run: npm run test:integration  (vitest)
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import { SignJWT } from 'jose';

// ---- Mock the Supabase service-role client with a programmable fake ----
// vi.hoisted keeps this mutable state available to the hoisted vi.mock factory.
const h = vi.hoisted(() => {
  return {
    rpc: vi.fn(),
    responder: null as null | ((q: any) => Promise<{ data: unknown; error?: unknown; count?: number }>),
  };
});

type Op = 'select' | 'insert' | 'update' | 'delete';
interface Q {
  table: string;
  op: Op;
  filters: Record<string, unknown>;
  values: unknown;
  single: boolean;
  maybeSingle: boolean;
  countMode?: string;
}

function makeFakeSupabase() {
  const createQuery = (table: string): any => {
    const q: Q = { table, op: 'select', filters: {}, values: undefined, single: false, maybeSingle: false };
    const chain: any = {
      select(_cols?: unknown, opts?: { count?: string }) {
        if (opts?.count) q.countMode = opts.count;
        return chain;
      },
      eq(k: string, v: unknown) { q.filters[k] = v; return chain; },
      in(k: string, v: unknown[]) { q.filters[k] = v; return chain; },
      order() { return chain; },
      range() { return chain; },
      insert(v: unknown) { q.op = 'insert'; q.values = v; return chain; },
      update(v: unknown) { q.op = 'update'; q.values = v; return chain; },
      delete() { q.op = 'delete'; return chain; },
      maybeSingle() { q.maybeSingle = true; return resolve(); },
      single() { q.single = true; return resolve(); },
      then(onFulfilled: any, onRejected: any) { return resolve().then(onFulfilled, onRejected); },
    };
    async function resolve() {
      const res = await (h.responder ?? defaultResponder)(q);
      let data = res.data;
      if (q.maybeSingle || q.single) {
        data = Array.isArray(data) ? (data[0] ?? null) : data;
      }
      return { data, error: res.error ?? null, count: res.count ?? 0 };
    }
    return chain;
  };

  return {
    rpc: h.rpc,
    from: (table: string) => createQuery(table),
    auth: {
      admin: {
        listUsers: async () => (h.responder ?? defaultResponder)({ table: '__auth_users', op: 'select', filters: {}, values: undefined, single: false, maybeSingle: false }),
      },
    },
  };
}

function defaultResponder(_q?: Q): Promise<{ data: unknown; error?: unknown; count?: number }> {
  return Promise.resolve({ data: [], error: null, count: 0 });
}

vi.mock('../src/db/supabase.js', () => ({
  getSupabaseAdmin: () => makeFakeSupabase(),
}));

// Import app AFTER the mock is registered (vi.mock is hoisted, so this is fine).
import { createApp } from '../src/app.js';

const JWT_SECRET = new TextEncoder().encode('test-jwt-secret-for-integration-tests-only-32chars!');
const ISSUER = 'https://test-supabase.example.co.uk/auth/v1';

function signToken(opts: { sub?: string; email?: string; issuer?: string; expiresIn?: string; secret?: Uint8Array } = {}) {
  const payload: Record<string, unknown> = {};
  if (opts.email !== undefined) payload.email = opts.email;
  let jwt = new SignJWT(payload).setProtectedHeader({ alg: 'HS256' });
  if (opts.sub !== undefined) jwt = jwt.setSubject(opts.sub);
  jwt = jwt.setIssuer(opts.issuer ?? ISSUER).setAudience('authenticated').setIssuedAt();
  if (opts.expiresIn !== undefined) jwt = jwt.setExpirationTime(opts.expiresIn);
  return jwt.sign(opts.secret ?? JWT_SECRET);
}

let app: ReturnType<typeof createApp>;

const ACTOR = '11111111-1111-4111-8111-111111111111'; // owner acting user
const OTHER = '22222222-2222-4222-8222-222222222222'; // another member
const OUTSIDE = '33333333-3333-4333-8333-333333333333'; // non-member
const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function membership(role: string, userId = ACTOR, orgId = ORG) {
  return { id: 'mem-1', organization_id: orgId, user_id: userId, role, joined_at: new Date().toISOString() };
}

beforeAll(() => {
  process.env.SUPABASE_URL = 'https://test-supabase.example.co.uk';
  process.env.SUPABASE_JWT_SECRET = 'test-jwt-secret-for-integration-tests-only-32chars!';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-role-key-for-integration-tests-only';
  process.env.NODE_ENV = 'test';
  process.env.CORS_ORIGIN = 'http://localhost:5173';
  app = createApp();
});

afterAll(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_JWT_SECRET;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
});

beforeEach(() => {
  h.rpc.mockReset();
  h.responder = async (q) => {
    // Default: empty results, no error.
    if (q.table === 'organization_members' && q.op === 'select') {
      // Return the acting user's membership if filters match a known membership.
      const orgId = q.filters.organization_id;
      const userId = q.filters.user_id;
      const role = q.filters.role;
      if (orgId === ORG && userId === ACTOR) {
        if (role && role !== 'Owner') return { data: null, error: null };
        return { data: membership('Owner'), error: null };
      }
      if (orgId === ORG && userId === OTHER) return { data: membership('Admin', OTHER), error: null };
      if (orgId === ORG && userId === OUTSIDE) return { data: null, error: null };
      // owner-count query (no user_id filter, role=Owner)
      if (orgId === ORG && !userId && role === 'Owner') return { data: [], count: 1, error: null };
      return { data: null, error: null };
    }
    if (q.table === 'organizations' && q.op === 'select') {
      if (q.filters.id === ORG) return { data: { id: ORG, name: 'Test Org', slug: 'test-org', created_at: new Date().toISOString(), updated_at: new Date().toISOString() }, error: null };
      return { data: null, error: null };
    }
    if (q.table === 'user_profiles' && q.op === 'select') return { data: [], error: null };
    if (q.table === '__auth_users') return { data: { users: [] }, error: null };
    return { data: [], error: null };
  };
});

// =====================================================================
// 1. JWT authentication middleware (real crypto, no DB for /me)
// =====================================================================
describe('Authentication middleware (JWT verification)', () => {
  it('returns 401 when Authorization header is missing', async () => {
    const res = await request(app).get('/api/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('UNAUTHORIZED');
  });

  it('returns 401 when scheme is not Bearer', async () => {
    const res = await request(app).get('/api/auth/me').set('Authorization', 'Basic abc');
    expect(res.status).toBe(401);
  });

  it('returns 401 for a malformed token', async () => {
    const res = await request(app).get('/api/auth/me').set('Authorization', 'Bearer not.a.jwt');
    expect(res.status).toBe(401);
  });

  it('returns 401 for a correctly-signed but expired token', async () => {
    const token = await signToken({ sub: ACTOR, expiresIn: '-1h' });
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
  });

  it('returns 401 for a token signed with the wrong secret', async () => {
    const wrong = new TextEncoder().encode('wrong-secret-wrong-secret-wrong-secret!!');
    const token = await signToken({ sub: ACTOR, secret: wrong });
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
  });

  it('returns 401 for a token from the wrong issuer', async () => {
    const token = await signToken({ sub: ACTOR, issuer: 'https://evil.example.com/auth/v1' });
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
  });

  it('returns 401 for a token missing the subject claim', async () => {
    const token = await signToken({ email: 'nouser@example.com' }); // no sub
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(401);
  });

  it('returns 200 and req.user with verified id+email for a valid token', async () => {
    const token = await signToken({ sub: ACTOR, email: 'owner@example.com' });
    const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
    expect(res.status).toBe(200);
    expect(res.body.user.id).toBe(ACTOR);
    expect(res.body.user.email).toBe('owner@example.com');
  });

  it('returns 500 CONFIG_ERROR when SUPABASE_URL (issuer) is not configured — fails closed', async () => {
    const saved = process.env.SUPABASE_URL;
    delete process.env.SUPABASE_URL;
    try {
      const token = await signToken({ sub: ACTOR });
      const res = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${token}`);
      expect(res.status).toBe(500);
      expect(res.body.error.code).toBe('CONFIG_ERROR');
      // Must not be a misleading 401.
      expect(res.status).not.toBe(401);
    } finally {
      process.env.SUPABASE_URL = saved;
    }
  });
});

// =====================================================================
// 2. Organization route authorization (mocked data layer)
// =====================================================================
describe('Organization routes — authorization', () => {
  const ownerToken = () => signToken({ sub: ACTOR, email: 'owner@example.com' });
  const adminToken = () => signToken({ sub: OTHER, email: 'admin@example.com' });
  const outsideToken = () => signToken({ sub: OUTSIDE, email: 'out@example.com' });

  it('POST /orgs requires authentication (401 without token)', async () => {
    const res = await request(app).post('/api/orgs').send({ name: 'X', slug: 'x' });
    expect(res.status).toBe(401);
  });

  it('POST /orgs validates input (400 on missing slug)', async () => {
    const res = await request(app).post('/api/orgs').set('Authorization', `Bearer ${await ownerToken()}`).send({ name: 'X' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('GET /orgs/:orgId returns 403 for a non-member (cross-org blocked)', async () => {
    h.responder = async (q) => {
      if (q.table === 'organization_members' && q.op === 'select') {
        // OUTSIDE is not a member; org exists.
        if (q.filters.organization_id === ORG && q.filters.user_id === OUTSIDE) return { data: null, error: null };
        return { data: null, error: null };
      }
      if (q.table === 'organizations' && q.op === 'select') return { data: { id: ORG }, error: null };
      return { data: null, error: null };
    };
    const res = await request(app).get(`/api/orgs/${ORG}`).set('Authorization', `Bearer ${await outsideToken()}`);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('GET /orgs/:orgId returns 404 when the org does not exist', async () => {
    h.responder = async (q) => {
      if (q.table === 'organization_members' && q.op === 'select') return { data: null, error: null };
      if (q.table === 'organizations' && q.op === 'select') return { data: null, error: null };
      return { data: null, error: null };
    };
    const res = await request(app).get(`/api/orgs/${ORG}`).set('Authorization', `Bearer ${await ownerToken()}`);
    expect(res.status).toBe(404);
  });

  it('GET /orgs/:orgId returns 200 for a member', async () => {
    const res = await request(app).get(`/api/orgs/${ORG}`).set('Authorization', `Bearer ${await ownerToken()}`);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(ORG);
  });

  it('POST /orgs/:orgId/invite returns 403 for a Sales Representative', async () => {
    h.responder = async (q) => {
      if (q.table === 'organization_members' && q.op === 'select') {
        // ACTOR is a Sales Rep here.
        if (q.filters.organization_id === ORG && q.filters.user_id === ACTOR) return { data: membership('Sales Representative'), error: null };
        return { data: null, error: null };
      }
      return { data: null, error: null };
    };
    const res = await request(app)
      .post(`/api/orgs/${ORG}/invite`)
      .set('Authorization', `Bearer ${await ownerToken()}`)
      .send({ email: 'new@example.com', role: 'Sales Representative' });
    expect(res.status).toBe(403);
  });

  const invite = () => request(app).post('/api/orgs/'+ORG+'/invite');
  const invitation = {email:'new@example.com',role:'Sales Representative'};
  it('blocks direct unauthenticated and non-member invitations before the RPC', async()=>{
    await invite().send(invitation).expect(401);
    await invite().set('Authorization','Bearer '+await outsideToken()).send(invitation).expect(403);
    await invite().set('Authorization','Bearer '+await adminToken()).send({...invitation,role:'Owner'}).expect(400);
    expect(h.rpc).not.toHaveBeenCalled();
  });
  it.each([['FORBIDDEN',403],['NOT_FOUND',404],['ALREADY_MEMBER',409]] as const)(
    'honors transactional invite rejection %s without falling back to inserts', async(error,status)=>{
      h.rpc.mockResolvedValueOnce({data:{error}});
      await invite().set('Authorization','Bearer '+await ownerToken()).send(invitation).expect(status);
      expect(h.rpc).toHaveBeenCalledTimes(1);
    });
  it('fails closed if the invite RPC is unavailable',async()=>{
    h.rpc.mockResolvedValueOnce({error:{code:'PGRST202'}});
    await invite().set('Authorization','Bearer '+await ownerToken()).send(invitation).expect(500);
  });
  it('Admin invites only through the RPC with authenticated actor and membership',async()=>{
    h.rpc.mockResolvedValueOnce({data:{userId:'44444444-4444-4444-8444-444444444444',role:invitation.role}});
    const res = await request(app)
      .post(`/api/orgs/${ORG}/invite`)
      .set('Authorization', `Bearer ${await adminToken()}`)
      .send({ email: 'new@example.com', role: 'Sales Representative' });
    expect(res.status).toBe(201);
    expect(res.body.userId).toBe('44444444-4444-4444-8444-444444444444');
    expect(h.rpc).toHaveBeenCalledWith('invite_member',{p_org:ORG,p_actor:OTHER,p_membership:'mem-1',
      p_email:invitation.email,p_role:invitation.role});
  });

  it('PATCH role returns 403 when an Admin tries to assign the Owner role (privilege guard)', async () => {
    h.rpc.mockResolvedValueOnce({data:{error:"FORBIDDEN"}});
    const res = await request(app)
      .patch(`/api/orgs/${ORG}/members/${ACTOR}/role`)
      .set('Authorization', `Bearer ${await adminToken()}`)
      .send({ role: 'Owner' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('PATCH role returns 403 when a Sales Rep tries any role change', async () => {
    h.responder = async (q) => {
      if (q.table === 'organization_members' && q.op === 'select') {
        if (q.filters.organization_id === ORG && q.filters.user_id === ACTOR) return { data: membership('Sales Representative'), error: null };
        return { data: null, error: null };
      }
      return { data: null, error: null };
    };
    const res = await request(app)
      .patch(`/api/orgs/${ORG}/members/${OTHER}/role`)
      .set('Authorization', `Bearer ${await ownerToken()}`) // ACTOR is Sales Rep in this responder
      .send({ role: 'Admin' });
    expect(res.status).toBe(403);
  });

  it('PATCH role rejects invalid role value (400)', async () => {
    const res = await request(app)
      .patch(`/api/orgs/${ORG}/members/${OTHER}/role`)
      .set('Authorization', `Bearer ${await ownerToken()}`)
      .send({ role: 'Superuser' });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('PATCH role returns 409 LAST_OWNER when the last Owner is demoted (service guard)', async () => {
    h.rpc.mockResolvedValueOnce({data:{error:"LAST_OWNER"}});
    const res = await request(app)
      .patch(`/api/orgs/${ORG}/members/${ACTOR}/role`)
      .set('Authorization', `Bearer ${await ownerToken()}`) // owner demoting self
      .send({ role: 'Admin' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('LAST_OWNER');
  });

  it('PATCH role allows an Owner to demote an Admin when a second Owner exists', async () => {
    h.rpc.mockResolvedValueOnce({data:{userId:OTHER,role:"Sales Representative"}});
    const res = await request(app)
      .patch(`/api/orgs/${ORG}/members/${OTHER}/role`)
      .set('Authorization', `Bearer ${await ownerToken()}`)
      .send({ role: 'Sales Representative' });
    expect(res.status).toBe(200);
    expect(h.rpc).toHaveBeenCalledWith('change_member_role', {
      p_org: ORG, p_actor: ACTOR, p_target: OTHER, p_role: 'Sales Representative',
    });
    expect(res.body).toEqual({userId:OTHER,role:'Sales Representative'});
  });
});

// =====================================================================
// 3. Error responses do not leak internal DB details
// =====================================================================
describe('Error responses do not leak internal details', () => {
  it('does not echo Supabase/DB error text when a service call fails', async () => {
    const SECRET_MARKER = 'SUPABASE-PASSWORD-LEAK-MARKER';
    h.rpc.mockResolvedValueOnce({error:{message:SECRET_MARKER}});
    const res = await request(app)
      .patch(`/api/orgs/${ORG}/members/${OTHER}/role`)
      .set('Authorization', `Bearer ${await signToken({ sub: ACTOR })}`)
      .send({ role: 'Sales Representative' });
    // 500, and the internal marker must NOT appear in the body.
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain(SECRET_MARKER);
    expect(res.body.error.message).toBe('Failed to update member role');
  });
});
