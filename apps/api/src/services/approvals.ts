import { getSupabaseAdmin } from '../db/supabase.js';
import { AppError } from '../middleware/errors.js';
import { logActivity } from './leads.js';
import { LEAD_ACTIVITY_TYPES } from '@ai-leadflow/shared';

const APPROVAL_STATUSES = ['pending', 'approved', 'rejected', 'executed', 'failed'] as const;


interface ApprovalRow {
  id: string; organization_id: string; lead_id: string; message_id: string; status: string;
  reviewed_by: string | null; reviewed_at: string | null; review_notes: string | null;
  expires_at: string | null; revoked_at: string | null; created_at: string; updated_at: string;
}
interface MessageRow {
  id: string; organization_id: string; lead_id: string; review_version: string; message_type: string; channel: string | null; recipient: string | null; subject: string | null;
  body: string; status: string; generated_by_ai: boolean; created_by: string | null;
  edited_by: string | null; edited_at: string | null; created_at: string; updated_at: string;
}
interface LeadRow { organization_id: string; id: string; full_name: string; email: string; company: string; status: string; assigned_to: string | null; }
interface HistoryRow {
  id: string; organization_id: string; approval_id: string; lead_id: string; message_id: string;
  old_status: string | null; new_status: string; changed_by: string | null; change_notes: string | null; created_at: string;
}

function mapApproval(row: ApprovalRow) {
  return {
    id: row.id, organizationId: row.organization_id, leadId: row.lead_id, messageId: row.message_id,
    status: row.status, reviewedBy: row.reviewed_by, reviewedAt: row.reviewed_at,
    expiresAt: row.expires_at ?? null, revokedAt: row.revoked_at ?? null, reviewNotes: row.review_notes, createdAt: row.created_at, updatedAt: row.updated_at,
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
function mapLeadRef(row: LeadRow) {
  return { id: row.id, organizationId: row.organization_id, fullName: row.full_name, email: row.email, company: row.company, status: row.status };
}
function mapHistory(row: HistoryRow) {
  return {
    id: row.id, organizationId: row.organization_id, approvalId: row.approval_id, leadId: row.lead_id,
    messageId: row.message_id, oldStatus: row.old_status, newStatus: row.new_status,
    changedBy: row.changed_by, changeNotes: row.change_notes, createdAt: row.created_at,
  };
}

function applyFilters(qb: any, orgId: string, leadId?: string, statuses?: string[]) {
  qb.eq('organization_id', orgId);
  if (leadId) qb.eq('lead_id', leadId);
  if (statuses && statuses.length) qb.in('status', statuses);
  return qb;
}

// ---------------------------------------------------------------------------
// All mutations (approve/reject/edit) are executed by atomic, row-locked RPCs
// (migration 0006) that: lock the approval row, authorize inside the DB, verify
// the content snapshot under lock (stale), and update approval+message atomically.
// History is written once by trg_approval_history. The service only maps results.
// ---------------------------------------------------------------------------
function transitionError(r: any): AppError {
  switch (r?.error) {
    case 'not_found': return new AppError(404, 'NOT_FOUND', 'Approval not found');
    case 'forbidden': return new AppError(403, 'FORBIDDEN', 'Not authorized');
    case 'stale': return new AppError(409, 'CONFLICT', 'Message content changed after review; the approval is stale and must be re-reviewed');
    case 'invalid_state': return new AppError(409, 'CONFLICT', `Approval is already ${r.current_status ?? 'in another state'}`);
    case 'invalid_status': return new AppError(400, 'BAD_REQUEST', 'Invalid approval status');
    default: return new AppError(409, 'CONFLICT', 'Could not transition approval');
  }
}
function editError(r: any): AppError {
  switch (r?.error) {
    case 'not_found': return new AppError(404, 'NOT_FOUND', 'Approval not found');
    case 'forbidden': return new AppError(403, 'FORBIDDEN', 'Not authorized to edit this draft');
    case 'stale': return new AppError(409, 'CONFLICT', 'Draft changed. Review the latest version.');
    case 'invalid_body': return new AppError(400, 'BAD_REQUEST', 'Message body cannot be empty');
    case 'invalid_state': return new AppError(409, 'CONFLICT', `Only pending approvals can be edited (current: ${r.current_status ?? 'state'})`);
    default: return new AppError(409, 'CONFLICT', 'Could not edit draft');
  }
}

async function callTransition(orgId: string, approvalId: string, userId: string, newStatus: 'approved' | 'rejected', notes?: string, version?: string) {
  const sb = getSupabaseAdmin();
  const { data, error } = await sb.rpc('transition_approval', {
    p_approval_id: approvalId, p_org_id: orgId, p_reviewer: userId,
    p_expected_version: version ?? null, p_new_status: newStatus, p_notes: notes ?? null,
  });
  if (error?.code === '23514') throw new AppError(409, 'CONFLICT', 'Delivery target changed. Regenerate the draft.');
  if (error) throw new AppError(500, 'INTERNAL_SERVER_ERROR', 'Failed to transition approval');
  const r = data as any;
  if (!r?.ok) throw transitionError(r);
  return { approval: mapApproval(r.approval as ApprovalRow), message: mapMessage(r.message as MessageRow) };
}

export async function editApproval(
  orgId: string, approvalId: string, userId: string, _role: string,
  input: { expectedVersion: string; subject?: string; body?: string },
) {
  const sb = getSupabaseAdmin();
  const { data, error } = await sb.rpc('edit_draft', {
    p_approval_id: approvalId, p_org_id: orgId, p_reviewer: userId,
    p_expected_version: input.expectedVersion, p_subject: input.subject ?? null, p_body: input.body ?? null,
  });
  if (error) throw new AppError(500, 'INTERNAL_SERVER_ERROR', 'Failed to edit draft');
  const r = data as any;
  if (!r?.ok) throw editError(r);
  await logActivity(orgId, r.approval.lead_id, LEAD_ACTIVITY_TYPES.MESSAGE_EDITED,
    'Draft edited before approval', { approvalId, messageId: r.message.id }, userId).catch(() => {});
  return { approval: mapApproval(r.approval as ApprovalRow), message: mapMessage(r.message as MessageRow) };
}

export async function approveApproval(
  orgId: string, approvalId: string, userId: string, _role: string, version: string, notes?: string,
) {
  const r = await callTransition(orgId, approvalId, userId, 'approved', notes, version);
  await logActivity(orgId, r.message.leadId, LEAD_ACTIVITY_TYPES.APPROVED,
    'Draft approved (authorized for future execution)', { approvalId, messageId: r.message.id }, userId).catch(() => {});
  return r;
}

export async function rejectApproval(
  orgId: string, approvalId: string, userId: string, _role: string, version: string, reason?: string,
) {
  const r = await callTransition(orgId, approvalId, userId, 'rejected', reason, version);
  await logActivity(orgId, r.message.leadId, LEAD_ACTIVITY_TYPES.REJECTED, 'Draft rejected', {
    approvalId, messageId: r.message.id, reason: reason ?? null,
  }, userId).catch(() => {});
  return r;
}

export async function listApprovals(
  orgId: string,
  q: { status?: string; leadId?: string; page: number; pageSize: number; sortBy: string; sortOrder: 'asc' | 'desc' },
) {
  const sb = getSupabaseAdmin();
  const statuses = q.status
    ? q.status.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
    : undefined;
  if (statuses) {
    const invalid = statuses.filter((s) => !APPROVAL_STATUSES.includes(s as (typeof APPROVAL_STATUSES)[number]));
    if (invalid.length) throw new AppError(400, 'BAD_REQUEST', `Invalid approval status: ${invalid.join(', ')}`);
  }

  // PostgREST returns the filtered total with the page. Only a past-end
  // range can require a separate count to preserve empty-page semantics.
  const offset = (q.page - 1) * q.pageSize;
  const pageQb = sb.from('approval_summaries').select('approval,lead,message', { count: 'exact' });
  applyFilters(pageQb, orgId, q.leadId, statuses);
  const page = await pageQb.order(q.sortBy, { ascending: q.sortOrder === 'asc' }).order('id').range(offset, offset + q.pageSize - 1);
  let count = page.count;
  if (page.error) {
    if (offset === 0 || page.status !== 416 || page.error.code !== 'PGRST103')
      throw new AppError(500, 'INTERNAL_SERVER_ERROR', 'Failed to list approvals');
    const fallback = sb.from('approval_queue').select('id', { count: 'exact', head: true });
    applyFilters(fallback, orgId, q.leadId, statuses);
    const summary = await fallback;
    if (summary.error) throw new AppError(500, 'INTERNAL_SERVER_ERROR', 'Failed to count approvals');
    count = summary.count;
  }
  if (count == null) throw new AppError(500, 'INTERNAL_SERVER_ERROR', 'Missing approval count');
  const total = count;
  return {
    items: page.data ?? [],
    pagination: {
      page: q.page, pageSize: q.pageSize, total,
      totalPages: Math.ceil(total / q.pageSize), hasMore: q.page * q.pageSize < total,
    },
  };
}

export async function getApproval(orgId: string, approvalId: string) {
  const sb = getSupabaseAdmin();
  const {data,error}=await sb.from('review_snapshot').select('approval,lead,message,history')
    .eq('organization_id',orgId).eq('id',approvalId).maybeSingle();
  if(error) throw AppError.internal('Failed to read approval');
  if(!data) throw AppError.notFound('Approval not found');
  const {approval,lead,message,history}=data as unknown as {
    approval:ApprovalRow;lead:LeadRow|null;message:MessageRow|null;history:HistoryRow[];
  };
  return {
    approval: mapApproval(approval),
    lead: lead ? mapLeadRef(lead as LeadRow) : null,
    message: message ? mapMessage(message as MessageRow) : null,
    history: ((history ?? []) as HistoryRow[]).map(mapHistory),
  };
}

export async function revokeApproval(org: string, approval: string, actor: string) {
  const {data,error}=await getSupabaseAdmin().rpc('revoke_delivery',{p_org:org,p_actor:actor,p_approval:approval});
  if(error) throw AppError.internal('Revocation failed');
  if(!data || typeof data !== 'object' || !('revoked' in data) || data.revoked!==true) {
    throw new AppError(409,'CONFLICT','Approval unavailable or delivery already authorized');
  }
  return {revoked:true};
}
