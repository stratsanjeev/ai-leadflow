import { ScoreBreakdownSchema } from './leads.js';
import { z } from 'zod';
import {
  AI_SCORE_TIERS,
  MESSAGE_TYPES,
  MESSAGE_STATUSES,
  QUALIFICATION_STATUSES,
} from '../constants/index.js';

// NOTE: approval_queue.status / approval_history.new_status are LOWERCASE in the
// database (CHECK constraints), so approval statuses here use lowercase values to
// match the DB. (The shared APPROVAL_STATUSES constant is capitalized and does not
// match these columns; the API/DB layer uses the DB values.)

const aiTier = z.enum([AI_SCORE_TIERS.HOT, AI_SCORE_TIERS.WARM, AI_SCORE_TIERS.COLD]);
const messageType = z.enum(Object.values(MESSAGE_TYPES) as [string, ...string[]]);
const messageStatus = z.enum(Object.values(MESSAGE_STATUSES) as [string, ...string[]]);
const qualificationStatus = z.enum(Object.values(QUALIFICATION_STATUSES) as [string, ...string[]]);
const approvalStatus = z.enum(['pending', 'approved', 'rejected', 'executed', 'failed']);
const channel = z.enum(['email', 'whatsapp']);

// ---------------------------------------------------------------------------
// AI qualification (on-demand)
// ---------------------------------------------------------------------------
export const QualifyLeadRequestSchema = z.object({ force: z.boolean().optional() }).strict();

export const QualificationResponseSchema = z.object({
  id: z.string().uuid(),
  leadId: z.string().uuid(),
  organizationId: z.string().uuid(),
  aiScore: z.number().int().min(0).max(100),
  aiScoreTier: aiTier,
  customerIntent: z.string(),
  qualificationSummary: z.string(),
  reasoning: z.string().nullable().optional(),
  scoreBreakdown: ScoreBreakdownSchema.nullable().optional(),
  status: qualificationStatus,
  provider: z.string().nullable().optional(),
  model: z.string().nullable().optional(),
  analyzedAt: z.string().nullable().optional(),
  createdAt: z.string(),
  requalified: z.boolean().optional(),
});
export type QualificationResponse = z.infer<typeof QualificationResponseSchema>;

// ---------------------------------------------------------------------------
// AI message generation (drafts) + approval handoff
// ---------------------------------------------------------------------------
export const GenerateMessageRequestSchema = z
  .object({
    messageType,
    channel: channel.optional().default('email'),
    tone: z.string().max(120).optional(),
  })
  .strict();

const MessageRefSchema = z.object({
  reviewVersion: z.string().uuid(),
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  leadId: z.string().uuid(),
  messageType,
  channel: channel.nullable().optional(),
  recipient: z.string().nullable().optional(),
  subject: z.string().nullable().optional(),
  body: z.string(),
  status: messageStatus,
  generatedByAi: z.boolean(),
  createdBy: z.string().uuid().nullable().optional(),
  editedBy: z.string().uuid().nullable().optional(),
  editedAt: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

const ApprovalRefSchema = z.object({
  expiresAt: z.string().nullable(), revokedAt: z.string().nullable(),
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  leadId: z.string().uuid(),
  messageId: z.string().uuid(),
  status: approvalStatus,
  reviewedBy: z.string().uuid().nullable().optional(),
  reviewedAt: z.string().nullable().optional(),
  reviewNotes: z.string().nullable().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const GenerateMessageResponseSchema = z.object({
  message: MessageRefSchema,
  approval: ApprovalRefSchema,
  channel,
});
export type GenerateMessageResponse = z.infer<typeof GenerateMessageResponseSchema>;
export type RegenerateMessageResponse = GenerateMessageResponse;

// ---------------------------------------------------------------------------
// Human approval engine
// ---------------------------------------------------------------------------
export const ListApprovalsQuerySchema = z.object({
  status: z.string().optional(), // comma-separated lowercase approval statuses
  leadId: z.string().uuid().optional(),
  page: z.coerce.number().int().min(1).max(10000).optional().default(1),
  pageSize: z.coerce.number().int().min(1).max(20).optional().default(20),
  sortBy: z.enum(['created_at', 'updated_at', 'status']).optional().default('created_at'),
  sortOrder: z.enum(['asc', 'desc']).optional().default('desc'),
});

const LeadRefSchema = z.object({
  organizationId: z.string().uuid(),
  id: z.string().uuid(),
  fullName: z.string(),
  email: z.string(),
  company: z.string(),
  status: z.string(),
});

const ApprovalHistoryResponseSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  approvalId: z.string().uuid(),
  leadId: z.string().uuid(),
  messageId: z.string().uuid(),
  oldStatus: z.string().nullable(),
  newStatus: z.string(),
  changedBy: z.string().uuid().nullable(),
  changeNotes: z.string().nullable(),
  createdAt: z.string(),
});

export const ApprovalDetailResponseSchema = z.object({
  approval: ApprovalRefSchema,
  lead: LeadRefSchema,
  message: MessageRefSchema,
  history: z.array(ApprovalHistoryResponseSchema),
});
export type ApprovalDetailResponse = z.infer<typeof ApprovalDetailResponseSchema>;

const ApprovalListItemSchema = z.object({
  approval: ApprovalRefSchema.pick({id:true,organizationId:true,leadId:true,messageId:true,status:true,createdAt:true,revokedAt:true}),
  lead: LeadRefSchema.pick({id:true,organizationId:true,fullName:true,company:true}),
  message: MessageRefSchema.pick({id:true,organizationId:true,leadId:true,messageType:true,channel:true,subject:true}),
});
export const ApprovalListResponseSchema = z.object({
  items: z.array(ApprovalListItemSchema),
  pagination: z.object({
    page: z.number(),
    pageSize: z.number(),
    total: z.number(),
    totalPages: z.number(),
    hasMore: z.boolean(),
  }),
});
export type ApprovalListItem = z.infer<typeof ApprovalListItemSchema>;

export const ApproveApprovalRequestSchema = z.object({ expectedVersion: z.string().uuid(), notes: z.string().max(2000).optional() }).strict();
export const RejectApprovalRequestSchema = z.object({ expectedVersion: z.string().uuid(), reason: z.string().max(2000).optional() }).strict();
export const EditApprovalRequestSchema = z
  .object({
    expectedVersion: z.string().uuid(),
    subject: z.string().max(200).optional(),
    body: z.string().min(1).max(5000).optional(),
  })
  .strict()
  .refine((d) => d.subject !== undefined || d.body !== undefined, {
    message: 'Provide subject and/or body to edit',
  });

export type ApproveApprovalInput = z.infer<typeof ApproveApprovalRequestSchema>;
export type RejectApprovalInput = z.infer<typeof RejectApprovalRequestSchema>;
export type EditApprovalInput = z.infer<typeof EditApprovalRequestSchema>;
export type ListApprovalsQuery = z.infer<typeof ListApprovalsQuerySchema>;

export const OrgIdParamsSchema = z.object({ orgId: z.string().uuid() });
export const OrgLeadMessageParamsSchema = z.object({
  orgId: z.string().uuid(), leadId: z.string().uuid(), messageId: z.string().uuid(),
});
export const OrgApprovalParamsSchema = z.object({
  orgId: z.string().uuid(), approvalId: z.string().uuid(),
});
export const RegenerateMessageRequestSchema = z
  .object({ messageType: messageType.optional(), channel: channel.optional(), tone: z.string().max(120).optional() })
  .strict();

export type RegenerateMessageInput = z.infer<typeof RegenerateMessageRequestSchema>;
export type ApprovalListResponse = z.infer<typeof ApprovalListResponseSchema>;

export const ApprovalMutationResponseSchema = z.object({ approval: ApprovalRefSchema, message: MessageRefSchema });
export const RevokeApprovalResponseSchema = z.object({ revoked: z.literal(true) });
