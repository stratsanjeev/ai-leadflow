import { createHash } from 'crypto';
import { getSupabaseAdmin } from '../db/supabase.js';
import { AppError } from '../middleware/errors.js';
import { logActivity } from './leads.js';
import { getAiProvider, AIConfigurationError, AIError } from './ai/index.js';
import { messageOutputSchema } from './ai/outputs.js';
import { buildMessagePrompt, type LeadContext } from './ai/prompts.js';
import { LEAD_ACTIVITY_TYPES } from '@ai-leadflow/shared';

interface LeadRow {
  qualification_revision: string;
  id: string; organization_id: string; full_name: string; email: string; phone: string | null;
  company: string; lead_source: string; interested_service: string | null; enquiry_message: string | null;
  created_at: string;
}
interface MessageRow {
  id: string; organization_id: string; lead_id: string; review_version: string; message_type: string; channel: string | null; recipient: string | null; subject: string | null;
  body: string; status: string; generated_by_ai: boolean; created_by: string | null;
  edited_by: string | null; edited_at: string | null; created_at: string; updated_at: string;
}
interface ApprovalRow {
  id: string; organization_id: string; lead_id: string; message_id: string; status: string;
  reviewed_by: string | null; reviewed_at: string | null; review_notes: string | null;
  content_hash: string | null; expires_at: string | null; revoked_at: string | null; created_at: string; updated_at: string;
}
/** Minimal qualification context used for message prompts (score/tier/intent/summary). */
interface QualificationContext { score: number; tier: string; intent: string; summary: string }

function hashContent(subject: string | null, body: string): string {
  return createHash('sha256').update(`${subject ?? ''}\n${body}`).digest('hex');
}

function toLeadContext(lead: LeadRow): LeadContext {
  return {
    fullName: lead.full_name, email: lead.email, phone: lead.phone, company: lead.company,
    leadSource: lead.lead_source, interestedService: lead.interested_service,
    enquiryMessage: lead.enquiry_message, createdAt: lead.created_at,
  };
}

function mapMessage(row: MessageRow) {
  return {
    id: row.id, organizationId: row.organization_id, leadId: row.lead_id, reviewVersion: row.review_version, messageType: row.message_type, channel: row.channel, recipient: row.recipient,
    subject: row.subject, body: row.body, status: row.status, generatedByAi: row.generated_by_ai,
    createdBy: row.created_by, editedBy: row.edited_by, editedAt: row.edited_at,
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function mapApproval(row: ApprovalRow) {
  return {
    id: row.id, organizationId: row.organization_id, leadId: row.lead_id, messageId: row.message_id,
    status: row.status, reviewedBy: row.reviewed_by, reviewedAt: row.reviewed_at,
    expiresAt: row.expires_at ?? null, revokedAt: row.revoked_at ?? null, reviewNotes: row.review_notes, createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function aiError(e: unknown): AppError {
  if (e instanceof AIConfigurationError) return new AppError(503, 'AI_NOT_CONFIGURED', e.message);
  if (e instanceof AIError) return new AppError(502, 'AI_UNAVAILABLE', e.message);
  return new AppError(502, 'AI_UNAVAILABLE', 'Message generation failed');
}

async function loadLeadContext(sb: ReturnType<typeof getSupabaseAdmin>, orgId: string, leadId: string) {
  // Use the composite relationship so tenant, lead and revision come from one snapshot.
  const { data: lead, error } = await sb.from('leads')
    .select('id,organization_id,full_name,email,phone,company,lead_source,interested_service,enquiry_message,created_at,qualification_revision,organizations(name),lead_qualifications!qualification_tenant_lead_fk(organization_id,lead_id,status,input_revision,ai_score,ai_score_tier,customer_intent,qualification_summary)')
    .eq('id', leadId).eq('organization_id', orgId).maybeSingle();
  if (error) throw AppError.internal('Failed to read draft context');
  if (!lead) throw new AppError(404, 'NOT_FOUND', 'Lead not found');
  const qual = lead.lead_qualifications;
  const qualification: QualificationContext | null =
    qual?.status === 'completed' && qual.organization_id === orgId && qual.lead_id === leadId &&
    qual.input_revision && qual.input_revision === lead.qualification_revision
      ? { score: qual.ai_score, tier: qual.ai_score_tier,
          intent: qual.customer_intent, summary: qual.qualification_summary }
      : null;
  return { leadRow: lead, qualification, organizationName: lead.organizations?.name ?? null };
}

interface DraftInput { messageType: string; channel: 'email' | 'whatsapp'; tone?: string }

async function createDraft(
  orgId: string, leadId: string, userId: string, input: DraftInput,
): Promise<{ message: ReturnType<typeof mapMessage>; approval: ReturnType<typeof mapApproval>; channel: 'email' | 'whatsapp' }> {
  const sb = getSupabaseAdmin();
  const { leadRow, qualification, organizationName } = await loadLeadContext(sb, orgId, leadId);
  const { systemPrompt, userPrompt } = buildMessagePrompt({
    lead: toLeadContext(leadRow),
    qualification: qualification
      ? { score: qualification.score, tier: qualification.tier, intent: qualification.intent, summary: qualification.summary }
      : null,
    messageType: input.messageType,
    channel: input.channel,
    tone: input.tone,
    organizationName,
  });

  let out: any;
  try {
    const provider = getAiProvider();
    out = await provider.generateStructured({ systemPrompt, userPrompt, outputSchema: messageOutputSchema, temperature: 0.4 });
  } catch (e) {
    await logActivity(orgId, leadId, LEAD_ACTIVITY_TYPES.MESSAGE_GENERATED, 'Message generation failed',
      { status: 'failed' }, userId).catch(() => {});
    throw aiError(e);
  }

  const subject = input.channel === 'email' ? (out.subject ?? '') : null;
  const body = out.body;
  const contentHash = hashContent(subject, body);

  const { data: msg, error: msgErr } = await sb
    .from('follow_up_messages')
    .insert({ organization_id: orgId, lead_id: leadId, message_type: input.messageType, channel: input.channel, recipient: input.channel === 'email' ? leadRow.email : leadRow.phone, subject, body, status: 'pending', generated_by_ai: true, created_by: userId })
    .select('*').single();
  if (msgErr || !msg) throw new AppError(500, 'INTERNAL_SERVER_ERROR', 'Failed to save message draft');

  const { data: appr, error: apprErr } = await sb
    .from('approval_queue')
    .insert({ organization_id: orgId, lead_id: leadId, message_id: (msg as MessageRow).id, status: 'pending', content_hash: contentHash })
    .select('*').single();
  if (apprErr || !appr) {
    // compensate: don't leave an orphan draft without an approval
    await sb.from('follow_up_messages').delete().eq('id', (msg as MessageRow).id).eq('organization_id', orgId);
    throw new AppError(500, 'INTERNAL_SERVER_ERROR', 'Failed to create approval');
  }

  await logActivity(orgId, leadId, LEAD_ACTIVITY_TYPES.MESSAGE_GENERATED, 'Follow-up draft generated', {
    messageId: (msg as MessageRow).id, messageType: input.messageType, channel: input.channel,
  }, userId).catch(() => {});
  await logActivity(orgId, leadId, LEAD_ACTIVITY_TYPES.APPROVAL_REQUESTED, 'Draft queued for approval', {
    approvalId: (appr as ApprovalRow).id, messageId: (msg as MessageRow).id,
  }, userId).catch(() => {});

  return { message: mapMessage(msg as MessageRow), approval: mapApproval(appr as ApprovalRow), channel: input.channel };
}

export async function generateMessage(
  orgId: string, leadId: string, userId: string, input: DraftInput,
): Promise<{ message: ReturnType<typeof mapMessage>; approval: ReturnType<typeof mapApproval>; channel: 'email' | 'whatsapp' }> {
  return createDraft(orgId, leadId, userId, input);
}

export async function regenerateMessage(
  orgId: string, leadId: string, userId: string, oldMessageId: string,
  overrides: Partial<DraftInput> = {},
): Promise<{ message: ReturnType<typeof mapMessage>; approval: ReturnType<typeof mapApproval>; channel: 'email' | 'whatsapp' }> {
  const sb = getSupabaseAdmin();
  const { data: old } = await sb.from('follow_up_messages').select('id,message_type,channel')
    .eq('id', oldMessageId).eq('lead_id', leadId).eq('organization_id', orgId).maybeSingle();
  if (!old) throw new AppError(404, 'NOT_FOUND', 'Message not found');
  // Creates a NEW draft + approval; the prior approved/sent records are untouched.
  return createDraft(orgId, leadId, userId, {
    messageType: overrides.messageType ?? old.message_type,
    channel: overrides.channel ?? (old.channel === 'whatsapp' ? 'whatsapp' : 'email'),
    tone: overrides.tone,
  });
}
