import { z } from 'zod';

const uuid = z.string().uuid();

export const ExecuteAutomationRequestSchema = z
  .object({
    approvalId: uuid,
    scheduledAt: z
      .string()
      .datetime({ offset: true })
      .refine((v) => Number.isFinite(Date.parse(v)))
      .optional(),
    timeZone: z
      .string()
      .max(80)
      .refine((zone) => {
        try {
          new Intl.DateTimeFormat('en', { timeZone: zone });
          return true;
        } catch {
          return false;
        }
      })
      .optional(),
    /** Optional client idempotency key; replays return the existing execution. */
    idempotencyKey: z.string().min(8).max(200).optional(),
  })
  .strict()
  .refine((v) => {
    if (!v.timeZone) return true;
    if (!v.scheduledAt || !Number.isFinite(Date.parse(v.scheduledAt))) return false;
    try {
      const part = new Intl.DateTimeFormat('en', {
        timeZone: v.timeZone,
        timeZoneName: 'longOffset',
      })
        .formatToParts(new Date(v.scheduledAt))
        .find((p) => p.type === 'timeZoneName')?.value;
      const offset = v.scheduledAt.match(/(Z|[+-]\d{2}:?\d{2})$/)?.[0]?.replace(':', '');
      return (
        (part === 'GMT' ? '+0000' : part?.slice(3).replace(':', '')) ===
        (offset === 'Z' ? '+0000' : offset)
      );
    } catch {
      return false;
    }
  }, 'Supply a scheduled instant whose UTC offset matches the time zone');
export const ReconcileDeliverySchema = z
  .object({
    decision: z.enum(['accepted', 'not_accepted']),
    evidenceRef: z.string().regex(/^[a-zA-Z0-9_.:-]{4,128}$/),
  })
  .strict();
export type ReconcileDelivery = z.infer<typeof ReconcileDeliverySchema>;
export type ExecuteAutomationRequest = z.infer<typeof ExecuteAutomationRequestSchema>;

export const AutomationExecutionSchema = z.object({
  id: uuid,
  organizationId: uuid,
  workflowId: uuid,
  approvalId: uuid.nullable(),
  status: z.enum(['pending', 'running', 'success', 'failed', 'skipped', 'cancelled', 'uncertain']),
  scheduledAt: z.string().nullable().optional(),
  timeZone: z.string().nullable().optional(),
  dueAt: z.string().nullable().optional(),
  attemptCount: z.number().int().optional(),
  retryAfter: z.string().nullable().optional(),
  retryable: z.boolean().optional(),
  attempts: z
    .array(
      z.object({
        number: z.number(),
        startedAt: z.string(),
        sendingAt: z.string().nullable(),
        finishedAt: z.string(),
        outcome: z.string(),
        code: z.string().nullable(),
        providerId: z.string().nullable(),
      }),
    )
    .optional(),
  result: z.record(z.string(), z.any()).nullable(),
  errorMessage: z.string().nullable(),
  idempotencyKey: z.string().nullable(),
  startedAt: z.string(),
  completedAt: z.string().nullable(),
  durationMs: z.number().nullable(),
});
export type AutomationExecutionView = z.infer<typeof AutomationExecutionSchema>;

export const ExecutionParamsSchema = z.object({ orgId: uuid, executionId: uuid });
export const RetryParamsSchema = z.object({ orgId: uuid, executionId: uuid });

export const ExecutionStatusResponseSchema = z.object({
  execution: AutomationExecutionSchema,
  approvalStatus: z.string().nullable(),
  messageStatus: z.string().nullable(),
});
export type ExecutionStatusResponse = z.infer<typeof ExecutionStatusResponseSchema>;

/** Org params (/:orgId/...). */
export const OrgParamsSchema = z.object({ orgId: uuid });
export type OrgParams = z.infer<typeof OrgParamsSchema>;

/** GET /api/analytics/overview query (optional date range; RPC defaults if absent). */
export const AnalyticsQuerySchema = z.object({
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
}).refine(({ from, to }) => {
  const now = Date.now();
  const day = 86400000;
  return (to ? Date.parse(to) : now) - (from ? Date.parse(from) : now - 30 * day) <= 366 * day;
}, 'Maximum analytics range is 366 days');

/** GET /api/automations/:orgId/executions query (pagination + optional status filter). */
export const AutomationExecutionsListSchema = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  status: z
    .enum(['pending', 'running', 'success', 'failed', 'skipped', 'cancelled', 'uncertain'])
    .optional(),
});
export type AutomationExecutionsList = z.infer<typeof AutomationExecutionsListSchema>;

export const DeliveryCommandSchema = z.object({
  executionId: uuid,
  status: AutomationExecutionSchema.shape.status,
  replayed: z.boolean().optional(),
});
export const AutomationStatsSchema = z.object({
  organizationId: uuid,
  total: z.number(),
  pending: z.number(),
  running: z.number(),
  success: z.number(),
  failed: z.number(),
  cancelled: z.number(),
  uncertain: z.number(),
  skipped: z.number(),
  overdue: z.number(),
});
export type DeliveryCommand = z.infer<typeof DeliveryCommandSchema>;
export type AutomationStats = z.infer<typeof AutomationStatsSchema>;

const count = z.number().int().nonnegative();
export const AnalyticsOverviewResponseSchema = z.object({
  organizationId: uuid,
  range: z.object({ from: z.string(), to: z.string() }),
  kpis: z.object({
    total_leads: count, new_leads: count, qualified_leads: count, hot_leads: count,
    warm_leads: count, cold_leads: count, converted_leads: count, conversion_rate: z.number().min(0).max(1),
    pending_approvals: count, executed_followups: count,
  }),
  daily: z.array(z.object({ date: z.string(), inbound: count, qualified: count })),
  sources: z.array(z.object({ source: z.string(), count })),
  pipeline: z.array(z.object({ status: z.string(), count })),
});
export const ExecutionListResponseSchema = z.object({
  executions: z.array(AutomationExecutionSchema), limit: count, offset: count,
});
export const WorkflowListResponseSchema = z.array(z.object({
  organizationId: uuid,
  id: z.string().uuid(), name: z.string(), workflow_type: z.string(), description: z.string().nullable(),
  is_active: z.boolean(), created_at: z.string(), updated_at: z.string(),
}));
export type AnalyticsOverviewResponse = z.infer<typeof AnalyticsOverviewResponseSchema>;
export type ExecutionListResponse = z.infer<typeof ExecutionListResponseSchema>;
export type WorkflowListResponse = z.infer<typeof WorkflowListResponseSchema>;
