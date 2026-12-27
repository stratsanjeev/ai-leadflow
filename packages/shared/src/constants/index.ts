export const USER_ROLES = {
  OWNER: 'Owner',
  ADMIN: 'Admin',
  SALES_REP: 'Sales Representative',
} as const;

export type UserRole = (typeof USER_ROLES)[keyof typeof USER_ROLES];

export const LEAD_STATUSES = {
  NEW: 'New',
  QUALIFIED: 'Qualified',
  AWAITING_APPROVAL: 'Awaiting Approval',
  IN_REVIEW: 'In Review',
  NURTURE: 'Nurture',
  CONTACTED: 'Contacted',
  FOLLOW_UP: 'Follow-up',
  CONVERTED: 'Converted',
  LOST: 'Lost',
} as const;

export type LeadStatus = (typeof LEAD_STATUSES)[keyof typeof LEAD_STATUSES];

export const LEAD_PRIORITIES = {
  HIGH: 'High',
  MEDIUM: 'Medium',
  LOW: 'Low',
  NORMAL: 'Normal',
} as const;

export type LeadPriority = (typeof LEAD_PRIORITIES)[keyof typeof LEAD_PRIORITIES];

export const AI_SCORE_TIERS = {
  HOT: 'Hot',
  WARM: 'Warm',
  COLD: 'Cold',
} as const;

export type AIScoreTier = (typeof AI_SCORE_TIERS)[keyof typeof AI_SCORE_TIERS];

export const APPROVAL_STATUSES = {
  PENDING: 'Pending',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  EXECUTED: 'Executed',
  FAILED: 'Failed',
} as const;

export type ApprovalStatus = (typeof APPROVAL_STATUSES)[keyof typeof APPROVAL_STATUSES];

export const MESSAGE_TYPES = {
  INITIAL_RESPONSE: 'Initial response',
  FOLLOW_UP: 'Follow-up',
  APPOINTMENT_ENQUIRY: 'Appointment enquiry',
  SERVICE_INFORMATION: 'Service information',
  RE_ENGAGEMENT: 'Re-engagement',
} as const;

export type MessageType = (typeof MESSAGE_TYPES)[keyof typeof MESSAGE_TYPES];

export const MESSAGE_STATUSES = {
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  EXECUTED: 'executed',
  FAILED: 'failed',
} as const;

export type MessageStatus = (typeof MESSAGE_STATUSES)[keyof typeof MESSAGE_STATUSES];

export const QUALIFICATION_STATUSES = {
  PENDING: 'pending',
  COMPLETED: 'completed',
  FAILED: 'failed',
} as const;

export type QualificationStatus = (typeof QUALIFICATION_STATUSES)[keyof typeof QUALIFICATION_STATUSES];

export const AUTOMATION_WORKFLOW_TYPES = {
  NEW_LEAD_NOTIFICATION: 'New Lead Notification',
  AI_QUALIFICATION: 'AI Qualification',
  TEAM_NOTIFICATION: 'Team Notification',
  APPROVAL_TASK: 'Approval Task',
  APPROVED_FOLLOW_UP: 'Approved Follow-up',
  RE_ENGAGEMENT: 'Re-engagement',
} as const;

export type AutomationWorkflowType = (typeof AUTOMATION_WORKFLOW_TYPES)[keyof typeof AUTOMATION_WORKFLOW_TYPES];

export const EXECUTION_STATUSES = {
  PENDING: 'pending', CANCELLED: 'cancelled', UNCERTAIN: 'uncertain',
  RUNNING: 'running',
  SUCCESS: 'success',
  FAILED: 'failed',
  SKIPPED: 'skipped',
} as const;

export type ExecutionStatus = (typeof EXECUTION_STATUSES)[keyof typeof EXECUTION_STATUSES];

export const INTEGRATION_TYPES = {
  WEBSITE_FORM: 'Website Form',
  LLM_PROVIDER: 'LLM Provider',
  EMAIL_SERVICE: 'Email Service',
  EXTERNAL_CRM: 'External CRM',
} as const;

export type IntegrationType = (typeof INTEGRATION_TYPES)[keyof typeof INTEGRATION_TYPES];

export const LEAD_ACTIVITY_TYPES = {
  CREATED: 'created',
  UPDATED: 'updated',
  ASSIGNED: 'assigned',
  STATUS_CHANGED: 'status_changed',
  QUALIFICATION: 'qualification',
  MESSAGE_GENERATED: 'message_generated',
  MESSAGE_EDITED: 'message_edited',
  APPROVAL_REQUESTED: 'approval_requested',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  MESSAGE_EXECUTED: 'message_executed',
  EXECUTION_TRIGGERED: 'automation_execution',
  EXECUTION_FAILED: 'automation_failed',
  NOTES_ADDED: 'notes_added',
  ARCHIVED: 'archived',
} as const;

export type LeadActivityType = (typeof LEAD_ACTIVITY_TYPES)[keyof typeof LEAD_ACTIVITY_TYPES];