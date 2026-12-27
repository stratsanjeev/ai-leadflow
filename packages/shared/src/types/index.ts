import { z } from 'zod';
import {
  LEAD_STATUSES,
  LEAD_PRIORITIES,
  AI_SCORE_TIERS,
  APPROVAL_STATUSES,
  MESSAGE_TYPES,
  MESSAGE_STATUSES,
  QUALIFICATION_STATUSES,
  AUTOMATION_WORKFLOW_TYPES,
  EXECUTION_STATUSES,
  INTEGRATION_TYPES,
  USER_ROLES,
} from '../constants/index.js';

export interface HealthCheckResponse {
  status: 'ok' | 'error';
  timestamp: string;
  service: string;
  version: string;
}

export const HealthCheckResponseSchema = z.object({
  status: z.enum(['ok', 'error']),
  timestamp: z.string(),
  service: z.string(),
  version: z.string(),
});

export interface UserProfile {
  id: string;
  email: string;
  fullName: string;
  organizationId: string;
  role: (typeof USER_ROLES)[keyof typeof USER_ROLES];
}

export const UserProfileSchema = z.object({
  id: z.string().uuid(),
  email: z.string().email(),
  fullName: z.string().min(1),
  organizationId: z.string().uuid(),
  role: z.enum([USER_ROLES.OWNER, USER_ROLES.ADMIN, USER_ROLES.SALES_REP]),
});

export interface UserProfileRecord {
  id: string;
  displayName?: string;
  avatarUrl?: string;
  timezone: string;
  locale: string;
  createdAt: string;
  updatedAt: string;
}

export const UserProfileRecordSchema = z.object({
  id: z.string().uuid(),
  displayName: z.string().optional(),
  avatarUrl: z.string().url().optional(),
  timezone: z.string(),
  locale: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export interface LeadBase {
  id: string;
  organizationId: string;
  fullName: string;
  email: string;
  phone?: string;
  company: string;
  leadSource: string;
  leadSourceId?: string;
  status: (typeof LEAD_STATUSES)[keyof typeof LEAD_STATUSES];
  priority: (typeof LEAD_PRIORITIES)[keyof typeof LEAD_PRIORITIES];
  aiScore?: number;
  aiScoreTier?: (typeof AI_SCORE_TIERS)[keyof typeof AI_SCORE_TIERS];
  assignedTo?: string;
  isArchived: boolean;
  createdAt: string;
  updatedAt: string;
}

export const LeadBaseSchema = z.object({
  id: z.string().uuid(),
  organizationId: z.string().uuid(),
  fullName: z.string().min(1),
  email: z.string().email(),
  phone: z.string().optional(),
  company: z.string().min(1),
  leadSource: z.string().min(1),
  leadSourceId: z.string().uuid().optional(),
  status: z.enum([
    LEAD_STATUSES.NEW,
    LEAD_STATUSES.QUALIFIED,
    LEAD_STATUSES.AWAITING_APPROVAL,
    LEAD_STATUSES.IN_REVIEW,
    LEAD_STATUSES.NURTURE,
    LEAD_STATUSES.CONTACTED,
    LEAD_STATUSES.FOLLOW_UP,
    LEAD_STATUSES.CONVERTED,
    LEAD_STATUSES.LOST,
  ]),
  priority: z.enum([
    LEAD_PRIORITIES.HIGH,
    LEAD_PRIORITIES.MEDIUM,
    LEAD_PRIORITIES.LOW,
    LEAD_PRIORITIES.NORMAL,
  ]),
  aiScore: z.number().min(0).max(100).optional(),
  aiScoreTier: z.enum([AI_SCORE_TIERS.HOT, AI_SCORE_TIERS.WARM, AI_SCORE_TIERS.COLD]).optional(),
  assignedTo: z.string().uuid().optional(),
  isArchived: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export interface LeadQualification {
  id: string;
  leadId: string;
  organizationId: string;
  aiScore: number;
  aiScoreTier: (typeof AI_SCORE_TIERS)[keyof typeof AI_SCORE_TIERS];
  customerIntent: string;
  qualificationSummary: string;
  reasoning?: string;
  scoreBreakdown?: import('../schemas/leads.js').ScoreBreakdown | null;
  status: (typeof QUALIFICATION_STATUSES)[keyof typeof QUALIFICATION_STATUSES];
  analyzedAt?: string;
  createdAt: string;
}

export interface FollowUpMessage {
  id: string;
  organizationId: string;
  leadId: string;
  messageType: (typeof MESSAGE_TYPES)[keyof typeof MESSAGE_TYPES];
  subject?: string;
  body: string;
  status: (typeof MESSAGE_STATUSES)[keyof typeof MESSAGE_STATUSES];
  generatedByAi: boolean;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalQueueItemBase {
  id: string;
  organizationId: string;
  leadId: string;
  messageId: string;
  status: (typeof APPROVAL_STATUSES)[keyof typeof APPROVAL_STATUSES];
  reviewedBy?: string;
  reviewedAt?: string;
  reviewNotes?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ApprovalHistory {
  id: string;
  organizationId: string;
  approvalId: string;
  leadId: string;
  messageId: string;
  oldStatus?: string;
  newStatus: string;
  changedBy?: string;
  changeNotes?: string;
  createdAt: string;
}

export interface LeadActivity {
  id: string;
  organizationId: string;
  leadId: string;
  activityType: string;
  description?: string;
  metadata?: Record<string, unknown>;
  createdBy?: string;
  createdAt: string;
}

export interface LeadNote {
  id: string;
  organizationId: string;
  leadId: string;
  content: string;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
}

export interface LeadSource {
  id: string;
  organizationId?: string;
  name: string;
  isDefault: boolean;
  createdAt: string;
}

export interface AutomationWorkflow {
  id: string;
  organizationId: string;
  name: string;
  workflowType: (typeof AUTOMATION_WORKFLOW_TYPES)[keyof typeof AUTOMATION_WORKFLOW_TYPES];
  description?: string;
  config?: Record<string, unknown>;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AutomationExecution {
  id: string;
  organizationId: string;
  workflowId: string;
  approvalId?: string;
  status: (typeof EXECUTION_STATUSES)[keyof typeof EXECUTION_STATUSES];
  result?: Record<string, unknown>;
  errorMessage?: string;
  scheduledAt?: string | null;
  timeZone?: string | null;
  dueAt?: string | null;
  attemptCount?: number;
  retryAfter?: string | null;
  retryable?: boolean;
  startedAt: string;
  completedAt?: string;
  durationMs?: number;
  createdAt: string;
}

export interface IntegrationConfig {
  id: string;
  organizationId: string;
  integrationType: (typeof INTEGRATION_TYPES)[keyof typeof INTEGRATION_TYPES];
  name: string;
  config: Record<string, unknown>;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AuditLog {
  id: string;
  organizationId?: string;
  userId?: string;
  action: string;
  entityType?: string;
  entityId?: string;
  details?: Record<string, unknown>;
  ipAddress?: string;
  userAgent?: string;
  createdAt: string;
}

export interface OrganizationBase {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  updatedAt: string;
}

export interface OrganizationMemberBase {
  id: string;
  organizationId: string;
  userId: string;
  role: (typeof USER_ROLES)[keyof typeof USER_ROLES];
  joinedAt: string;
  createdAt: string;
  updatedAt: string;
}