import { getSupabaseAdmin } from '../db/supabase.js';
import { AppError } from '../middleware/errors.js';
import {
  WorkflowListResponseSchema, AutomationStatsSchema, AnalyticsOverviewResponseSchema,
  DeliveryCommandSchema,
  type ExecuteAutomationRequest,
  type ReconcileDelivery,
} from '@ai-leadflow/shared';
import type { Database } from '../types/database.js';

type ExecutionRow = Database['public']['Tables']['automation_executions']['Row'];
function command(data: unknown, error: unknown) {
  if (error) throw new AppError(500, 'INTERNAL_SERVER_ERROR', 'Queue operation failed');
  if (data && typeof data === 'object' && 'error' in data) {
    if (data.error === 'forbidden') throw AppError.forbidden('Requires Admin or Owner');
    if (data.error === 'missing') throw new AppError(404, 'NOT_FOUND', 'Execution not found');
    throw new AppError(409, 'CONFLICT', 'Ineligible delivery or conflicting request');
  }
  return DeliveryCommandSchema.parse(data);
}

export async function enqueue(org: string, actor: string, body: ExecuteAutomationRequest) {
  const { data, error } = await getSupabaseAdmin().rpc('queue_delivery', {
    p_org: org,
    p_actor: actor,
    p_approval: body.approvalId,
    p_key: body.idempotencyKey ?? null,
    p_zone: body.timeZone ?? null,
    p_due: body.scheduledAt ?? null,
  });
  return command(data, error);
}

export async function manage(org: string, actor: string, id: string, action: 'cancel' | 'retry') {
  const { data, error } = await getSupabaseAdmin().rpc('manage_delivery', {
    p_org: org,
    p_actor: actor,
    p_id: id,
    p_action: action,
  });
  return command(data, error);
}

export async function stats(org: string) {
  const { data, error } = await getSupabaseAdmin().rpc('delivery_stats', { p_org: org });
  if (error) throw new AppError(500, 'INTERNAL_SERVER_ERROR', 'Cannot load statistics');
  return AutomationStatsSchema.refine(row => row.organizationId === org).parse(data);
}

function mapExecution(
  r: Pick<
    ExecutionRow,
    | 'id'
    | 'organization_id'
    | 'workflow_id'
    | 'approval_id'
    | 'status'
    | 'result'
    | 'due_at'
    | 'schedule_zone'
    | 'scheduled_at'
    | 'attempt_count'
    | 'retry_after'
    | 'retryable'
    | 'error_message'
    | 'idempotency_key'
    | 'started_at'
    | 'completed_at'
    | 'duration_ms'
  >,
) {
  return {
    id: r.id,
    organizationId: r.organization_id,
    workflowId: r.workflow_id,
    approvalId: r.approval_id,
    status: r.status,
    result: r.result ?? null,
    dueAt: r.due_at,
    scheduledAt: r.scheduled_at,
    timeZone: r.schedule_zone,
    attemptCount: r.attempt_count,
    retryable: r.retryable,
    retryAfter: r.retry_after,
    errorMessage: r.error_message,
    idempotencyKey: r.idempotency_key,
    startedAt: r.started_at,
    completedAt: r.completed_at,
    durationMs: r.duration_ms,
  };
}
/** Get an execution with its approval/message status. */
export async function getExecution(orgId: string, executionId: string) {
  const sb = getSupabaseAdmin();
  const { data: ex } = await sb
    .from('automation_executions')
    .select('*')
    .eq('id', executionId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!ex) throw new AppError(404, 'NOT_FOUND', 'Execution not found');
  const { data: a } = await sb
    .from('approval_queue')
    .select('status,message_id')
    .eq('organization_id', orgId)
    .eq('id', ex.approval_id ?? '')
    .maybeSingle();
  const { data: m } = a
    ? await sb
        .from('follow_up_messages')
        .select('status')
        .eq('organization_id', orgId)
        .eq('id', a.message_id)
        .maybeSingle()
    : { data: null };
  return {
    execution: { ...mapExecution(ex), attempts: ex.attempts },
    approvalStatus: a?.status ?? null,
    messageStatus: m?.status ?? null,
  };
}

/** Analytics overview: real org-scoped, date-range aggregates (RPC 0011). */
export async function getAnalyticsOverview(orgId: string, from?: string, to?: string) {
  const sb = getSupabaseAdmin();
  const { data, error } = await sb.rpc('analytics_overview', {
    p_organization_id: orgId,
    p_from: from ?? null,
    p_to: to ?? null,
  });
  if (error)
    throw new AppError(500, 'INTERNAL_SERVER_ERROR', 'Failed to compute analytics overview');
  // The RPC returns { error: 'invalid_range' } (HTTP-200 jsonb) for from > to;
  // surface that as a 400 instead of handing the client an error object as data.
  if (data && typeof data === 'object' && (data as any).error) {
    throw new AppError(400, 'INVALID_RANGE', (data as any).message ?? String((data as any).error));
  }
  return AnalyticsOverviewResponseSchema.refine(row => row.organizationId === orgId).parse(data);
}

/** Automation execution history (org-scoped, paginated, optional status filter). */
export async function listAutomationExecutions(
  orgId: string,
  opts: { limit?: number; offset?: number; status?: string } = {},
) {
  const sb = getSupabaseAdmin();
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const offset = Math.max(opts.offset ?? 0, 0);
  let q = sb
    .from('automation_executions')
    .select(
      'id, organization_id, workflow_id, approval_id, status, scheduled_at, schedule_zone, due_at, attempt_count, retry_after, retryable, result, error_message, idempotency_key, started_at, completed_at, duration_ms, created_at',
    )
    .eq('organization_id', orgId);
  if (opts.status) q = q.eq('status', opts.status);
  q = q.order('started_at', { ascending: false }).range(offset, offset + limit - 1);
  const { data, error } = await q;
  if (error) throw new AppError(500, 'INTERNAL_SERVER_ERROR', 'Failed to list executions');
  return { executions: (data ?? []).map(mapExecution), limit, offset };
}

/** Automation workflows for an organization (org-scoped, any member). */
export async function listAutomationWorkflows(orgId: string) {
  const sb = getSupabaseAdmin();
  const { data, error } = await sb
    .from('automation_workflows')
    .select('id, organization_id, name, workflow_type, description, is_active, created_at, updated_at')
    .eq('organization_id', orgId)
    .order('created_at', { ascending: true });
  if (error) throw new AppError(500, 'INTERNAL_SERVER_ERROR', 'Failed to list workflows');
  return WorkflowListResponseSchema.refine(rows => rows.every(row => row.organizationId === orgId))
    .parse((data ?? []).map(({organization_id, ...workflow}) => ({...workflow, organizationId: organization_id})));
}

export async function reconcile(org: string, actor: string, id: string, body: ReconcileDelivery) {
  const { data, error } = await getSupabaseAdmin().rpc('reconcile_delivery', {
    p_org: org,
    p_actor: actor,
    p_id: id,
    p_decision: body.decision,
    p_evidence: body.evidenceRef,
  });
  return command(data, error);
}
