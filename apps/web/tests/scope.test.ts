import { test, expect } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import {
  WorkflowListResponseSchema,
  AutomationStatsSchema,
  AnalyticsOverviewResponseSchema,
} from '@ai-leadflow/shared';
import { checkScope } from '../src/scope';
import { uuid, org, user } from './fixtures';
const path = 'automations/' + org + '/workflows';
const workflow = {
  organizationId: org,
  id: uuid(9),
  name: 'Follow-up',
  workflow_type: 'Approved Follow-up',
  description: null,
  is_active: true,
  created_at: '2026-01-01',
  updated_at: '2026-01-01',
};
test('workflow identity survives parsing and matches the active tenant', () => {
  const rows = WorkflowListResponseSchema.parse([workflow]);
  expect(rows[0].organizationId).toBe(org);
  checkScope(path, rows, user);
});
test.each([
  { organizationId: uuid(22) },
  { organizationId: undefined },
  { organizationId: 'invalid' },
  { id: 'invalid' },
])('invalid workflow %j cannot populate query cache', async (change) => {
  const client = new QueryClient();
  const queryKey = [path];
  await expect(
    client.fetchQuery({
      queryKey,
      retry: false,
      queryFn: () => {
        const parsed = WorkflowListResponseSchema.parse([workflow, { ...workflow, ...change }]);
        checkScope(path, parsed, user);
        return parsed;
      },
    }),
  ).rejects.toThrow();
  expect(client.getQueryData(queryKey)).toBeUndefined();
  client.clear();
});
test('aggregate responses require their originating tenant', () => {
  const stats = {
    total: 0,
    pending: 0,
    running: 0,
    success: 0,
    failed: 0,
    cancelled: 0,
    uncertain: 0,
    skipped: 0,
    overdue: 0,
  };
  const overview = {
    range: { from: 'a', to: 'b' },
    kpis: {
      total_leads: 0,
      new_leads: 0,
      qualified_leads: 0,
      hot_leads: 0,
      warm_leads: 0,
      cold_leads: 0,
      converted_leads: 0,
      conversion_rate: 0,
      pending_approvals: 0,
      executed_followups: 0,
    },
    daily: [],
    sources: [],
    pipeline: [],
  };
  for (const [schema, route, value] of [
    [AutomationStatsSchema, 'automations/' + org + '/stats', stats],
    [AnalyticsOverviewResponseSchema, 'analytics/overview', overview],
  ] as const) {
    expect(schema.safeParse(value).success).toBe(false);
    const foreign = schema.parse({ ...value, organizationId: uuid(22) });
    expect(() => checkScope(route, foreign, user, org)).toThrow();
  }
});
