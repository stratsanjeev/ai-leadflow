import type { Page } from 'playwright-core';
export const uuid = (n: number) => '11111111-1111-4111-8111-' + String(n).padStart(12, '0');
export const org = uuid(1),
  user = uuid(2),
  leadId = uuid(3),
  approvalId = uuid(4),
  exec = uuid(5);
const now = new Date().toISOString(),
  email = 'reviewer@example.test';
const userRow = {
  id: user,
  email,
  aud: 'authenticated',
  role: 'authenticated',
  created_at: now,
  user_metadata: {},
  app_metadata: {},
};
const token =
  'test.' +
  Buffer.from(JSON.stringify({ sub: user, exp: Math.floor(Date.now() / 1000) + 3600 })).toString(
    'base64url',
  ) +
  '.test';
const session = {
  user: userRow,
  access_token: token,
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  token_type: 'bearer',
  refresh_token: 'test-refresh',
};
const originalLead = {
  id: leadId,
  organizationId: org,
  fullName: 'Jamie Rowe',
  company: 'Example Labs',
  email: 'jamie@example.test',
  leadSource: 'Website',
  status: 'New',
  priority: 'Normal',
  isArchived: false,
  createdAt: now,
  updatedAt: now,
};
const originalApproval = {
  id: approvalId,
  organizationId: org,
  messageId: uuid(6),
  leadId,
  status: 'pending',
  expiresAt: null,
  revokedAt: null,
  createdAt: now,
  updatedAt: now,
};
const pagination = { page: 1, pageSize: 15, total: 1, totalPages: 1, hasMore: false };
export function fixtures() {
  const state = {
    role: 'Owner',
    version: uuid(7),
    text: 'Please review this message',
    status: 'pending',
    execStatus: 'pending',
    qual: 'completed',
    conflict: false,
    noWorkspace: false,
    retryable: true,
    revoked: false,
    forbid: false,
    expired: false,
    failed: false,
    loginFail: false,
    mixed: '',
    delay: undefined as Promise<void> | undefined,
    extraMembers: false,
    org,
    requests: [] as {
      path: string;
      method: string;
      body: Record<string, unknown>;
      query: string;
    }[],
  };
  async function attach(page: Page, base: string) {
    await page.route('**/*', async (route) => {
      const request = route.request(),
        url = new URL(request.url());
      if (url.origin === base) return route.continue();
      if (!['http://127.0.0.1:49000', 'http://127.0.0.1:49001'].includes(url.origin))
        return route.abort();
      const method = request.method();
      const reply = (json: unknown, status = 200) =>
        route.fulfill({
          json,
          status,
          headers: {
            'access-control-allow-origin': '*',
            'access-control-allow-methods': 'GET,POST,PATCH,OPTIONS',
            'access-control-allow-headers': '*',
          },
        });
      if (method === 'OPTIONS') return reply({});
      const path = url.pathname.replace('/api/', '');
      const body = request.postDataJSON() ?? {};
      state.requests.push({ path, method, body, query: url.search });
      if (path.startsWith('/auth/v1/token'))
        return state.loginFail || state.expired
          ? reply({ error: 'invalid_grant', message: 'Expired' }, 400)
          : reply(session);
      if (path.startsWith('/auth/v1/')) return reply(userRow);
      if (state.expired || request.headers().authorization !== 'Bearer ' + token)
        return reply({ error: { message: 'Expired' } }, 401);
      if (path === 'auth/me') return reply({ user: { id: user, email } });
      const o = request.headers()['x-organization-id'] || path.split('/')[1];
      const second = o === uuid(22);
      const key = (n: number) => uuid(n + (second ? 1000 : 0));
      const leadId = key(3),
        approvalId = key(4),
        exec = key(5);
      const lead = {
        ...originalLead,
        organizationId: o,
        id: leadId,
        ...(second
          ? { fullName: 'Second tenant', email: 'second@example.test', company: 'Second company' }
          : {}),
      };
      const approval = {
        ...originalApproval,
        id: approvalId,
        organizationId: o,
        messageId: key(6),
        leadId,
      };
      const organization = {
        id: org,
        name: 'Northstar',
        slug: 'northstar',
        createdAt: now,
        updatedAt: now,
      };
      if (path === 'orgs' && method === 'POST') {
        state.noWorkspace = false;
        return reply(organization, 201);
      }
      if (path === 'orgs' && state.noWorkspace) return reply([]);
      if (path === 'orgs')
        return reply([organization, { ...organization, id: uuid(22), name: 'Second workspace' }]);
      if (path.endsWith('/members') || path.endsWith('/members/me')) {
        const m = {
          id: key(8),
          organizationId: o,
          userId: user,
          role: state.role,
          createdAt: now,
          updatedAt: now,
          joinedAt: now,
          user: { id: user, fullName: 'Casey Lee' },
        };
        const offset = Number(url.searchParams.get('offset'));
        const many = state.extraMembers && !path.endsWith('/me');
        const data =
          many && offset < 100
            ? Array.from({ length: 20 }, (_, i) => ({
                ...m,
                id: key(200 + i + offset),
                userId: key(300 + i + offset),
                user: undefined,
              }))
            : [m];
        return reply({
          data,
          pagination: {
            total: many ? 101 : 1,
            limit: path.endsWith('/me') ? 1 : 20,
            offset,
            hasMore: many && offset < 100,
          },
        });
      }
      if (path === 'analytics/overview')
        return reply({
          organizationId: o,
          range: { from: now, to: now },
          kpis: {
            total_leads: 15,
            qualified_leads: 2,
            new_leads: 7,
            converted_leads: 1,
            hot_leads: 2,
            warm_leads: 6,
            cold_leads: 0,
            conversion_rate: 1 / 15,
            pending_approvals: 1,
            executed_followups: 2,
          },
          daily: [1, 2, 3, 4, 5].map((i) => ({
            date: '2026-12-0' + i,
            inbound: i,
            qualified: i % 3,
          })),
          sources: [{ source: 'Website', count: 15 }],
          pipeline: [{ status: 'New', count: 7 }],
        });
      if (path === 'leads/' + o) {
        if (!second && state.delay) await state.delay;
        if (state.failed) return reply({ error: { message: 'Internal' } }, 500);
        if (method === 'POST') return reply({ ...lead, fullName: body.full_name }, 201);
        return reply({
          data: [
            lead,
            ...(state.mixed === 'list'
              ? [{ ...originalLead, organizationId: uuid(22), fullName: 'Foreign lead' }]
              : []),
          ],
          pagination: {
            ...pagination,
            total: 16,
            totalPages: 2,
            hasMore: url.searchParams.get('page') !== '2',
          },
        });
      }
      if (path.endsWith('/execute')) return reply({ executionId: exec, status: 'pending' }, 202);
      if (path.endsWith('/notes') && method === 'POST')
        return reply(
          {
            id: uuid(19),
            leadId,
            organizationId: o,
            content: body.content,
            createdAt: now,
            updatedAt: now,
          },
          201,
        );
      const message = {
        id: key(6),
        leadId,
        organizationId: o,
        messageType: 'Follow-up',
        reviewVersion: state.version,
        channel: 'email',
        recipient: lead.email,
        subject: 'Introduction',
        body: state.text,
        status: state.status,
        generatedByAi: true,
        createdAt: now,
        updatedAt: now,
      };
      const entry = {
        approval: {
          ...approval,
          revokedAt: state.revoked ? now : null,
          status: state.status,
          expiresAt:
            state.status === 'approved' ? new Date(Date.now() + 86400000).toISOString() : null,
        },
        message,
        lead:
          state.mixed === 'tenant'
            ? { ...lead, organizationId: uuid(22) }
            : state.mixed === 'related'
              ? { ...lead, id: uuid(49) }
              : lead,
      };
      const qualification = {
        id: key(10),
        leadId,
        organizationId: o,
        aiScore: 87,
        aiScoreTier: 'Hot',
        customerIntent: 'Purchase',
        qualificationSummary: 'Strong fit',
        status: 'completed',
        createdAt: now,
        scoreBreakdown: {
          positiveSignals: ['Budget set'],
          concerns: ['Timing'],
          recommendedNextAction: 'Discuss scope',
        },
      };
      if (path === 'leads/' + o + '/' + leadId)
        return reply({
          ...lead,
          qualificationState: state.qual,
          ...(state.qual === 'completed'
            ? { qualification, aiScore: 87, aiScoreTier: 'Hot' }
            : { qualification: null }),
        });
      if (path.endsWith('/qualify'))
        return state.conflict
          ? reply({ error: { message: 'Conflict' } }, 409)
          : reply(qualification);
      if (path.endsWith('/regenerate'))
        return reply({ ...entry, approval: { ...entry.approval, id: key(70) }, channel: 'email' });
      if (path.endsWith('/messages')) return reply({ ...entry, channel: 'email' });
      if (path.endsWith('/activity') || path.endsWith('/notes'))
        return reply({ data: [], pagination });
      if (path === 'approvals/' + o) return reply({ items: [entry], pagination });
      if (path === 'approvals/' + o + '/' + key(70))
        return reply({ ...entry, approval: { ...entry.approval, id: key(70) }, history: [] });
      if (path === 'approvals/' + o + '/' + approvalId) {
        if (method === 'PATCH') {
          if (body.expectedVersion !== state.version)
            return reply({ error: { message: 'Stale' } }, 409);
          state.text = body.body;
          state.version = key(80);
        }
        return reply({ ...entry, history: [] });
      }
      if (path.endsWith('/revoke')) {
        state.revoked = true;
        return reply({ revoked: true });
      }
      if (path.endsWith('/approve') || path.endsWith('/reject')) {
        if (state.forbid) return reply({ error: { message: 'Denied' } }, 403);
        if (body.expectedVersion !== state.version)
          return reply({ error: { message: 'Stale' } }, 409);
        state.status = path.endsWith('/approve') ? 'approved' : 'rejected';
        return reply(entry);
      }
      if (path.endsWith('/stats'))
        return reply({
          organizationId: o,
          total: 1,
          pending: 1,
          running: 0,
          success: 0,
          failed: 0,
          cancelled: 0,
          uncertain: 0,
          skipped: 0,
          overdue: 0,
        });
      if (path.endsWith('/workflows')) {
        if (!second && state.delay) await state.delay;
        return reply([
          {
            organizationId: state.mixed === 'workflow' ? uuid(22) : o,
            id: key(9),
            name: second ? 'Second workflow' : 'Follow-up',
            workflow_type: 'Approved Follow-up',
            description: null,
            is_active: true,
            created_at: now,
            updated_at: now,
          },
        ]);
      }
      const execution = {
        id: exec,
        organizationId: o,
        workflowId: key(9),
        approvalId,
        status: state.execStatus,
        retryable: state.retryable,
        attemptCount: 1,
        startedAt: now,
        result: null,
        errorMessage: null,
        idempotencyKey: null,
        completedAt: null,
        durationMs: null,
        attempts: [
          {
            number: 1,
            startedAt: now,
            sendingAt: now,
            finishedAt: now,
            outcome: 'timeout',
            code: 'timeout',
            providerId: null,
          },
        ],
      };
      if (path.endsWith('/executions'))
        return reply({ executions: [execution], limit: 15, offset: 0 });
      if (path.endsWith('/executions/' + exec))
        return reply({ execution, approvalStatus: 'approved', messageStatus: 'approved' });
      if (path.endsWith('/reconcile')) {
        state.execStatus = 'success';
        return reply({ executionId: exec, status: 'success' });
      }
      if (path.endsWith('/cancel') || path.endsWith('/retry')) {
        state.execStatus = path.endsWith('/cancel') ? 'cancelled' : 'pending';
        return reply({ executionId: exec, status: state.execStatus });
      }
      return reply({ error: { message: 'Unsupported fixture' } }, 404);
    });
  }
  return { state, attach };
}
