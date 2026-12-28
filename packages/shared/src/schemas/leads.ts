import { z } from 'zod';
import {
  LEAD_STATUSES,
  LEAD_PRIORITIES,
  AI_SCORE_TIERS,
} from '../constants/index.js';

// ---------------------------------------------------------------------------
// Lead lifecycle vs. qualification vs. approval — kept strictly separate.
//   status               -> lifecycle (New ... Lost)          [LEAD_STATUSES]
//   aiScore/aiScoreTier  -> AI qualification result (read-only) [AI_SCORE_TIERS]
//   approval status      -> lives in approval_queue / messages (not on leads)
// Ordinary create/update payloads MUST NOT be able to set ai_score,
// ai_score_tier, qualification fields, organization_id, or id. Those schemas
// are .strict() so attempting to do so fails validation (400).
// ---------------------------------------------------------------------------

const LEAD_STATUS_VALUES = Object.values(LEAD_STATUSES);
const LEAD_PRIORITY_VALUES = Object.values(LEAD_PRIORITIES);
const AI_TIER_VALUES = Object.values(AI_SCORE_TIERS);

/** Comma-separated multi-value filter that is validated against `values`. */
function csvEnum<T extends string>(values: readonly T[]) {
  return z
    .string()
    .optional()
    .transform((v) => {
      if (v === undefined || v.trim() === '') return [] as T[];
      return v.split(',').map((s) => s.trim()).filter(Boolean) as T[];
    })
    .superRefine((arr, ctx) => {
      const bad = arr.filter((x) => !values.includes(x as T));
      if (bad.length > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `Invalid value(s): ${bad.join(', ')}. Allowed: ${values.join(', ')}`,
        });
      }
    });
}

/** Comma-separated free-text multi-value filter (trimmed, non-empty). No enum
 *  validation — lead sources are open-ended text in this schema. */
function csvText() {
  return z
    .string()
    .optional()
    .transform((v) => {
      if (v === undefined || v.trim() === '') return [] as string[];
      return v.split(',').map((s) => s.trim()).filter(Boolean);
    });
}

/** Coerce common boolean query representations ("true"/"false"/"1"/"0"). */
const boolQuery = z
  .enum(['true', 'false', '1', '0'])
  .optional()
  .transform((v) => (v === undefined ? undefined : v !== 'false' && v !== '0'));

// ---------------------------------------------------------------------------
// Create lead (authenticated, organization-scoped). AI fields forbidden.
// ---------------------------------------------------------------------------
export const CreateLeadSchema = z
  .object({
    full_name: z.string().min(1, 'full_name is required').max(120),
    email: z.string().email('A valid email is required').max(254),
    phone: z.string().max(40).optional(),
    company: z.string().min(1, 'company is required').max(120),
    lead_source: z.string().min(1).max(60).optional().default('Manual Entry'),
    interested_service: z.string().max(120).optional(),
    enquiry_message: z.string().max(5000).optional(),
    priority: z.enum(LEAD_PRIORITY_VALUES as [string, ...string[]]).optional().default('Normal'),
    // Optional assignment at creation; must be an existing member of the org
    // (enforced in the service). AI fields / organization_id / id are NOT
    // accepted here — .strict() rejects them.
    assigned_to: z.string().uuid().optional(),
  })
  .strict();

// ---------------------------------------------------------------------------
// Update lead (authenticated). All fields optional; partial update. AI fields,
// organization_id and id remain forbidden. assigned_to changes are restricted
// to Owner/Admin in the service; is_archived enables soft archive.
// ---------------------------------------------------------------------------
export const UpdateLeadSchema = z
  .object({
    expectedUpdatedAt: z.string().datetime({offset:true}),
    full_name: z.string().min(1).max(120).optional(),
    email: z.string().email().max(254).optional(),
    phone: z.string().max(40).nullable().optional(),
    company: z.string().min(1).max(120).optional(),
    lead_source: z.string().min(1).max(60).optional(),
    interested_service: z.string().max(120).nullable().optional(),
    enquiry_message: z.string().max(5000).nullable().optional(),
    status: z.enum(LEAD_STATUS_VALUES as [string, ...string[]]).optional(),
    priority: z.enum(LEAD_PRIORITY_VALUES as [string, ...string[]]).optional(),
    is_archived: z.boolean().optional(),
    assigned_to: z.string().uuid().nullable().optional(),
  })
  .strict();

export const GetLeadParamsSchema = z.object({
  leadId: z.string().uuid(),
});

export const OrgLeadParamsSchema = z.object({
  orgId: z.string().uuid(),
  leadId: z.string().uuid(),
});

/** OrgId-only params for collection routes (e.g. GET /api/leads/:orgId). */
export const OrgListParamsSchema = z.object({
  orgId: z.string().uuid(),
});

export const OrgLeadNoteParamsSchema = z.object({
  orgId: z.string().uuid(),
  leadId: z.string().uuid(),
  noteId: z.string().uuid(),
});

export const ListLeadsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10000).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
  q: z.string().trim().max(200).optional(), // free-text search
  status: csvEnum(LEAD_STATUS_VALUES).optional(), // lifecycle filter (comma-separated)
  leadSource: csvText().optional(), // free-text source filter (comma-separated)
  aiScoreTier: csvEnum(AI_TIER_VALUES).optional(), // qualification category filter
  assignedTo: z.string().uuid().optional(),
  includeArchived: boolQuery.optional(),
  createdFrom: z.string().datetime().optional(), // ISO 8601
  createdTo: z.string().datetime().optional(),
  sortBy: z
    .enum(['created_at', 'updated_at', 'full_name', 'email', 'status', 'priority', 'ai_score', 'lead_source'] as const)
    .optional()
    .default('created_at'),
  sortOrder: z.enum(['asc', 'desc']).optional().default('desc'),
});

// ---------------------------------------------------------------------------
// Internal notes
// ---------------------------------------------------------------------------
export const CreateLeadNoteSchema = z
  .object({
    content: z.string().min(1, 'Note content is required').max(5000),
  })
  .strict();

export const UpdateLeadNoteSchema = z
  .object({
    content: z.string().min(1).max(5000),
  })
  .strict();

export const ListLeadNotesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(10000).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).optional().default(25),
});

export const GetLeadNotesParamsSchema = z.object({
  leadId: z.string().uuid(),
  noteId: z.string().uuid(),
});

// ---------------------------------------------------------------------------
// Public website intake (no auth). Strict: cannot assign users, set AI
// qualification, choose status, or modify existing leads.
// ---------------------------------------------------------------------------
export const PublicLeadIngestSchema = z
  .object({
    organization_id: z.string().uuid().optional(),
    organization_slug: z.string().min(1).max(120).optional(),
    full_name: z.string().min(1).max(120),
    email: z.string().email().max(254),
    phone: z.string().max(40).optional(),
    company: z.string().min(1).max(120),
    interested_service: z.string().max(120).optional(),
    message: z.string().max(5000).optional(), // -> enquiry_message
    // Honeypot: real users leave this empty. Bots that fill it are rejected
    // (silently, without persisting).
    website: z.string().max(200).optional(),
  })
  .strict()
  // PostgreSQL text/jsonb cannot represent NUL or unpaired UTF-16 surrogates.
  .refine((data) => Object.values(data).every(value =>
    typeof value !== 'string' || (!value.includes('\0') && !/[\uD800-\uDFFF]/u.test(value))
  ), { message: 'Submission contains unsupported characters' })
  .refine((d) => Boolean(d.organization_id || d.organization_slug), {
    message: 'Provide either organization_id or organization_slug',
    path: ['organization_id'],
  });

// ---------------------------------------------------------------------------
// Response schemas (camelCase). Read-only AI fields are included for clients
// but are never part of any writable schema above.
// ---------------------------------------------------------------------------
export const LeadResponseSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  fullName: z.string(),
  email: z.string(),
  phone: z.string().nullable().optional(),
  company: z.string(),
  leadSource: z.string(),
  interestedService: z.string().nullable().optional(),
  enquiryMessage: z.string().nullable().optional(),
  status: z.enum(LEAD_STATUS_VALUES as [string, ...string[]]),
  priority: z.enum(LEAD_PRIORITY_VALUES as [string, ...string[]]),
  aiScore: z.number().int().min(0).max(100).nullable().optional(),
  aiScoreTier: z.enum(AI_TIER_VALUES as [string, ...string[]]).nullable().optional(),
  assignedTo: z.string().uuid().nullable().optional(),
  isArchived: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

// Current AI evidence and historical numeric contribution maps are both valid.
export const ScoreBreakdownSchema = z.union([
  z.object({
    positiveSignals: z.array(z.string()),
    concerns: z.array(z.string()),
    recommendedNextAction: z.string(),
  }).strict(),
  z.record(z.string(), z.number()).refine(record =>
    !['positiveSignals', 'concerns', 'recommendedNextAction'].some(key => Object.hasOwn(record, key)),
    { message: 'Structured evidence fields require the structured format' },
  ),
]);
export type ScoreBreakdown = z.infer<typeof ScoreBreakdownSchema>;

export const LeadQualificationResponseSchema = z.object({
  id: z.string().uuid(),
  leadId: z.string().uuid(),
  organizationId: z.string().uuid(),
  aiScore: z.number().int().min(0).max(100),
  aiScoreTier: z.enum(AI_TIER_VALUES as [string, ...string[]]),
  customerIntent: z.string(),
  qualificationSummary: z.string(),
  reasoning: z.string().nullable().optional(),
  scoreBreakdown: ScoreBreakdownSchema.nullable().optional(),
  status: z.enum(['pending', 'completed', 'failed']),
  analyzedAt: z.string().nullable().optional(),
  createdAt: z.string(),
});

export const LeadActivityResponseSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  leadId: z.string().uuid(),
  activityType: z.string(),
  description: z.string().nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).nullable().optional(),
  createdBy: z.string().uuid().nullable().optional(),
  createdAt: z.string(),
});

export const LeadNoteResponseSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  leadId: z.string().uuid(),
  content: z.string(),
  createdBy: z.string().uuid().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const LeadDetailResponseSchema = LeadResponseSchema.extend({
  qualificationState: z.enum(['missing','pending','failed','stale','completed']),
  qualification: LeadQualificationResponseSchema.nullable().optional(),
  activities: z.array(LeadActivityResponseSchema).optional(),
  notes: z.array(LeadNoteResponseSchema).optional(),
});

export const PaginationMetaSchema = z.object({
  page: z.number().int(),
  pageSize: z.number().int(),
  total: z.number().int(),
  totalPages: z.number().int(),
  hasMore: z.boolean(),
});

export const LeadListResponseSchema = z.object({
  data: z.array(LeadResponseSchema),
  pagination: PaginationMetaSchema,
});

export const LeadNoteListResponseSchema = z.object({
  data: z.array(LeadNoteResponseSchema),
  pagination: PaginationMetaSchema,
});

export const PublicLeadIngestResponseSchema = z.object({ success: z.literal(true) }).strict();
export const LeadActivityListResponseSchema = z.object({
  data: z.array(LeadActivityResponseSchema),
  pagination: PaginationMetaSchema,
});
export const LeadDeleteResponseSchema = z.object({ success: z.literal(true), leadId: z.string().uuid() });

// ---------------------------------------------------------------------------
// Inferred types
// ---------------------------------------------------------------------------
export type CreateLeadInput = z.infer<typeof CreateLeadSchema>;
export type UpdateLeadInput = z.infer<typeof UpdateLeadSchema>;
export type ListLeadsQuery = z.infer<typeof ListLeadsQuerySchema>;
export type CreateLeadNoteInput = z.infer<typeof CreateLeadNoteSchema>;
export type UpdateLeadNoteInput = z.infer<typeof UpdateLeadNoteSchema>;
export type PublicLeadIngestInput = z.infer<typeof PublicLeadIngestSchema>;
export type LeadResponse = z.infer<typeof LeadResponseSchema>;
export type LeadDetailResponse = z.infer<typeof LeadDetailResponseSchema>;
export type PublicLeadIngestResponse = z.infer<typeof PublicLeadIngestResponseSchema>;
export type LeadQualificationResponse = z.infer<typeof LeadQualificationResponseSchema>;
export type LeadActivityResponse = z.infer<typeof LeadActivityResponseSchema>;
export type LeadNoteResponse = z.infer<typeof LeadNoteResponseSchema>;

// Whitelist of sortable lead columns (validated at the query layer; the service
// never interpolates an arbitrary client string into ORDER BY).
export const LEAD_SORT_FIELDS = [
  'created_at',
  'updated_at',
  'full_name',
  'email',
  'status',
  'priority',
  'ai_score',
  'lead_source',
] as const;
export type LeadSortField = (typeof LEAD_SORT_FIELDS)[number];

export const SuppressionResponseSchema = z.object({ suppressed: z.literal(true) });
