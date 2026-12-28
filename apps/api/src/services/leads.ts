import { mapQualification } from './qualificationResult.js';
import { getSupabaseAdmin } from '../db/supabase.js';
import { AppError } from '../middleware/errors.js';
import type { Json, TablesUpdate } from '../types/database.js';
import {
  LEAD_ACTIVITY_TYPES,
  type LeadActivityResponse,
  type LeadDetailResponse,
  type LeadNoteResponse,
  type LeadResponse, type PublicLeadIngestInput,
  type ListLeadsQuery,
  type UpdateLeadInput,
} from '@ai-leadflow/shared';

// ---------------------------------------------------------------------------
// Row shapes (snake_case, as returned from PostgREST) and the snake->camel
// mappers used for API responses. AI fields (ai_score / ai_score_tier) are
// read-only: no writable schema accepts them and the service never writes them
// from request input, so ordinary create/update cannot overwrite AI results.
// ---------------------------------------------------------------------------

interface LeadRow {
  id: string;
  organization_id: string;
  full_name: string;
  email: string;
  phone: string | null;
  company: string;
  lead_source: string;
  interested_service: string | null;
  enquiry_message: string | null;
  assigned_to: string | null;
  status: string;
  priority: string;
  ai_score: number | null;
  ai_score_tier: string | null;
  is_archived: boolean;
  created_at: string;
  updated_at: string;
}

const LEAD_COLUMNS =
  'id, organization_id, full_name, email, phone, company, lead_source, interested_service, enquiry_message, assigned_to, status, priority, ai_score, ai_score_tier, is_archived, created_at, updated_at';

function mapLead(row: LeadRow): LeadResponse {
  return {
    id: row.id,
    organizationId: row.organization_id,
    fullName: row.full_name,
    email: row.email,
    phone: row.phone ?? undefined,
    company: row.company,
    leadSource: row.lead_source,
    interestedService: row.interested_service ?? undefined,
    enquiryMessage: row.enquiry_message ?? undefined,
    status: row.status as LeadResponse['status'],
    priority: row.priority as LeadResponse['priority'],
    aiScore: row.ai_score ?? undefined,
    aiScoreTier: (row.ai_score_tier as LeadResponse['aiScoreTier']) ?? undefined,
    assignedTo: row.assigned_to ?? undefined,
    isArchived: row.is_archived,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

interface ActivityRow {
  id: string;
  organization_id: string;
  lead_id: string;
  activity_type: string;
  description: string | null;
  metadata: unknown | null;
  created_by: string | null;
  created_at: string;
}

function mapActivity(r: ActivityRow): LeadActivityResponse {
  return {
    id: r.id,
    organizationId: r.organization_id,
    leadId: r.lead_id,
    activityType: r.activity_type,
    description: r.description ?? undefined,
    metadata: r.metadata as Record<string, unknown> | undefined,
    createdBy: r.created_by ?? undefined,
    createdAt: r.created_at,
  };
}

interface NoteRow {
  id: string;
  organization_id: string;
  lead_id: string;
  content: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

function mapNote(r: NoteRow): LeadNoteResponse {
  return {
    id: r.id,
    organizationId: r.organization_id,
    leadId: r.lead_id,
    content: r.content,
    createdBy: r.created_by ?? undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

// ---------------------------------------------------------------------------
// Authorization helpers (service layer — defense in depth behind the route RBAC).
// ---------------------------------------------------------------------------
export type CallerRole = 'Owner' | 'Admin' | 'Sales Representative';

const isAdmin = (role: CallerRole) => role === 'Owner' || role === 'Admin';

/** Sales Reps may only edit leads assigned to them and may not reassign/archive. */
export function assertCanEdit(
  role: CallerRole,
  leadAssignedTo: string | null,
  userId: string,
  opts: { reassign?: boolean; archive?: boolean } = {},
): void {
  if (isAdmin(role)) return;
  if (role === 'Sales Representative') {
    if (leadAssignedTo !== userId) {
      throw AppError.forbidden('You can only modify leads assigned to you', 'FORBIDDEN');
    }
    if (opts.reassign) throw AppError.forbidden('Only an Owner or Admin can reassign leads', 'FORBIDDEN');
    if (opts.archive) throw AppError.forbidden('Only an Owner or Admin can archive leads', 'FORBIDDEN');
    return;
  }
  throw AppError.forbidden('Insufficient role', 'FORBIDDEN');
}

// ---------------------------------------------------------------------------
// Activity logging (append-only). lead_activities has no UPDATE policy and an
// immutability trigger, so we only ever INSERT here.
// ---------------------------------------------------------------------------
export async function logActivity(
  orgId: string,
  leadId: string,
  activityType: string,
  description: string | null,
  metadata: unknown,
  createdBy: string | null,
): Promise<void> {
  const { error } = await getSupabaseAdmin()
    .from('lead_activities')
    .insert({ organization_id: orgId, lead_id: leadId, activity_type: activityType, description, metadata: (metadata ?? null) as Json, created_by: createdBy });
  if (error) {
    // Activity logging must never fail the primary operation; log server-side.
    console.error('[leads] activity insert failed:');
  }
}

// ---------------------------------------------------------------------------
// Create lead (authenticated). AI fields are never set from input.
// ---------------------------------------------------------------------------
export async function createLead(
  orgId: string,
  input: { full_name: string; email: string; phone?: string; company: string; lead_source?: string; interested_service?: string; enquiry_message?: string; priority?: string; assigned_to?: string },
): Promise<LeadResponse> {
  const admin = getSupabaseAdmin();

  // If an assignee is supplied, it must be a member of this organization.
  if (input.assigned_to) {
    const { data: member, error: mErr } = await admin
      .from('organization_members')
      .select('id')
      .eq('organization_id', orgId)
      .eq('user_id', input.assigned_to)
      .maybeSingle();
    if (mErr) throw AppError.internal('Failed to verify assignee');
    if (!member) throw AppError.badRequest('assigned_to must be a member of this organization', 'INVALID_ASSIGNEE');
  }

  const insertRow = {
    organization_id: orgId,
    full_name: input.full_name,
    email: input.email,
    phone: input.phone ?? null,
    company: input.company,
    lead_source: input.lead_source ?? 'Manual Entry',
    interested_service: input.interested_service ?? null,
    enquiry_message: input.enquiry_message ?? null,
    priority: input.priority ?? 'Normal',
    status: 'New',
    assigned_to: input.assigned_to ?? null,
    is_archived: false,
    // ai_score / ai_score_tier intentionally omitted (NULL) — set by AI pipeline (Phase 4).
  };

  const { data, error } = await admin.from('leads').insert(insertRow).select(LEAD_COLUMNS).single();
  if (error || !data) {
    console.error('[leads] create failed:');
    throw AppError.internal('Failed to create lead');
  }

  await logActivity(orgId, data.id, LEAD_ACTIVITY_TYPES.CREATED, 'Lead created', { lead_source: data.lead_source }, null);
  return mapLead({ ...data, ai_score: null, ai_score_tier: null } as LeadRow);
}

// ---------------------------------------------------------------------------
// List leads with filters, sorting, and pagination (all scoped to orgId).
// ---------------------------------------------------------------------------
interface LeadFilters {
  statuses: string[];
  sources: string[];
  tiers: string[];
  assignedTo?: string;
  includeArchived?: boolean;
  qText?: string;
  createdFrom?: string;
  createdTo?: string;
}

function escapeLike(s: string): string {
  return s.replace(/[\\%_]/g, (m) => `\\${m}`);
}

/** Strip characters that are structural to supabase's .or() filter syntax
 * (comma/paren/backslash/equal). Deliberately PRESERVED: '.' — Postgres ILIKE
 * treats '.' literally, and the .or() value is the remainder after the column
 * and operator separators, so dotted emails (e.g. carol@x.com) still match. */
function sanitizeOrTerm(s: string): string {
  return s.replace(/[,()\\=]/g, ' ').trim();
}

function applyLeadFilters(q: any, f: LeadFilters): any {
  if (f.statuses.length) q = q.in('status', f.statuses);
  if (f.sources.length) q = q.in('lead_source', f.sources);
  if (f.tiers.length) q = q.in('ai_score_tier', f.tiers);
  if (f.assignedTo) q = q.eq('assigned_to', f.assignedTo);
  if (!f.includeArchived) q = q.eq('is_archived', false);
  if (f.qText) {
    const term = sanitizeOrTerm(f.qText);
    if (term.length > 0) {
      const pat = `%${escapeLike(term)}%`;
      q = q.or(
        `full_name.ilike.${pat},email.ilike.${pat},company.ilike.${pat},interested_service.ilike.${pat},enquiry_message.ilike.${pat}`,
      );
    }
  }
  if (f.createdFrom) q = q.gte('created_at', f.createdFrom);
  if (f.createdTo) q = q.lte('created_at', f.createdTo);
  return q;
}

export async function listLeads(orgId: string, query: ListLeadsQuery): Promise<{ data: LeadResponse[]; pagination: unknown }> {
  const admin = getSupabaseAdmin();
  const { page, pageSize } = query;
  const filters: LeadFilters = {
    statuses: (query.status as string[]) ?? [],
    sources: (query.leadSource as string[]) ?? [],
    tiers: (query.aiScoreTier as string[]) ?? [],
    assignedTo: query.assignedTo,
    includeArchived: query.includeArchived ?? false,
    qText: query.q,
    createdFrom: query.createdFrom,
    createdTo: query.createdTo,
  };

  const offset = (page - 1) * pageSize;
  let pageQuery = applyLeadFilters(admin.from('leads_with_qualification').select(LEAD_COLUMNS, { count: 'exact' }), filters).eq('organization_id', orgId);
  // Whitelisted sort column (validated in the query schema); stable tiebreaker on id.
  pageQuery = pageQuery.order(query.sortBy, { ascending: query.sortOrder === 'asc', nullsFirst: false }).order('id', { ascending: true });
  const result = await pageQuery.range(offset, offset + pageSize - 1);
  let count = result.count;
  if (result.error) {
    // PostgREST omits the total for an out-of-range page.
    if (!offset || result.status !== 416 || result.error.code !== 'PGRST103')
      throw AppError.internal('Failed to list leads');
    const summary = await applyLeadFilters(admin.from('leads_with_qualification')
      .select('id', { count: 'exact', head: true }), filters).eq('organization_id', orgId);
    if (summary.error) throw AppError.internal('Failed to count leads');
    count = summary.count;
  }
  if (count == null) throw AppError.internal('Missing lead count');
  const data = result.data;
  const total = count;
  const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
  return {
    data: (data ?? []).map((r: LeadRow) => mapLead(r)),
    pagination: { page, pageSize, total, totalPages, hasMore: page < totalPages },
  };
}

// ---------------------------------------------------------------------------
// Get a single lead (scoped to org) with optional qualification + activities +
// notes attached. Returns 404 if the lead is not in the org (no cross-tenant leak).
// ---------------------------------------------------------------------------
export async function getLead(orgId: string, leadId: string): Promise<LeadDetailResponse> {
  const admin = getSupabaseAdmin();

  const { data: lead, error: leadError } = await admin
    .from('leads')
    .select(`${LEAD_COLUMNS}, qualification_revision`)
    .eq('id', leadId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (leadError) throw AppError.internal('Failed to fetch lead');
  if (!lead) throw AppError.notFound('Lead not found');
  const mapped = mapLead(lead as LeadRow);

  const [qualRes, actRes, noteRes] = await Promise.all([
    admin.from('lead_qualifications').select('*').eq('lead_id', leadId).eq('organization_id', orgId).order('analyzed_at', { ascending: false }).order('created_at', { ascending: false }).limit(1).maybeSingle(),
    admin.from('lead_activities').select('id, organization_id, lead_id, activity_type, description, metadata, created_by, created_at').eq('lead_id', leadId).eq('organization_id', orgId).order('created_at', { ascending: false }).limit(50),
    admin.from('lead_notes').select('id, organization_id, lead_id, content, created_by, created_at, updated_at').eq('lead_id', leadId).eq('organization_id', orgId).order('created_at', { ascending: false }).limit(50),
  ]);
  if (qualRes.error) throw AppError.internal('Failed to fetch qualification');
  if (actRes.error) throw AppError.internal('Failed to fetch activities');
  if (noteRes.error) throw AppError.internal('Failed to fetch notes');

  const stored = qualRes.data;
  const qualificationState = !stored ? 'missing'
    : !stored.input_revision || stored.input_revision !== lead.qualification_revision ? 'stale'
    : stored.status === 'completed' ? 'completed' : stored.status === 'pending' ? 'pending' : 'failed';
  const current = qualificationState === 'completed' ? stored : null;
  return {
    ...mapped, qualificationState,
    aiScore: current?.ai_score,
    aiScoreTier: current?.ai_score_tier as LeadResponse['aiScoreTier'] ?? undefined,
    qualification: current ? mapQualification(current) : null,
    activities: (actRes.data ?? []).map((r: ActivityRow) => mapActivity(r)),
    notes: (noteRes.data ?? []).map((r: NoteRow) => mapNote(r)),
  };
}

// ---------------------------------------------------------------------------
// Update lead (scoped to org). Enforces canEdit (incl. reassign/archive rules)
// and never writes ai_score/ai_score_tier/organization_id/id.
// ---------------------------------------------------------------------------
export async function updateLead(
  orgId: string,
  leadId: string,
  role: CallerRole,
  userId: string,
  input: UpdateLeadInput,
): Promise<LeadResponse> {
  const admin = getSupabaseAdmin();

  const { data: existing, error: exErr } = await admin
    .from('leads')
    .select('id, assigned_to')
    .eq('id', leadId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (exErr) throw AppError.internal('Failed to load lead');
  if (!existing) throw AppError.notFound('Lead not found');

  // A provided null (e.g. unassign) counts as provided; absent keys are undefined.
  const reassign = input.assigned_to !== undefined;
  const archive = input.is_archived !== undefined;
  assertCanEdit(role, (existing as { assigned_to: string | null }).assigned_to, userId, { reassign, archive });

  const update: TablesUpdate<'leads'> = {};
  if (input.full_name !== undefined) update.full_name = input.full_name;
  if (input.email !== undefined) update.email = input.email;
  if (input.phone !== undefined) update.phone = input.phone;
  if (input.company !== undefined) update.company = input.company;
  if (input.lead_source !== undefined) update.lead_source = input.lead_source;
  if (input.interested_service !== undefined) update.interested_service = input.interested_service;
  if (input.enquiry_message !== undefined) update.enquiry_message = input.enquiry_message;
  if (input.status !== undefined) update.status = input.status;
  if (input.priority !== undefined) update.priority = input.priority;
  if (input.is_archived !== undefined) update.is_archived = input.is_archived;
  if (input.assigned_to !== undefined) update.assigned_to = input.assigned_to;
  // ai_score / ai_score_tier / organization_id / id are NEVER written here.

  if (Object.keys(update).length === 0) throw AppError.badRequest('No updatable fields provided', 'NO_UPDATABLE_FIELDS');

  const { data, error } = await admin.from('leads').update(update).eq('id', leadId).eq('organization_id', orgId)
    .eq('updated_at',input.expectedUpdatedAt).select(LEAD_COLUMNS).maybeSingle();
  if (!error && !data) throw AppError.conflict('Lead changed. Refresh and review the latest record before editing again.');
  if (error || !data) {
    console.error('[leads] update failed:');
    throw AppError.internal('Failed to update lead');
  }

  const changes: string[] = [];
  if (reassign && (input.assigned_to ?? null) !== (existing as { assigned_to: string | null }).assigned_to) changes.push('assigned_to');
  if (archive) changes.push('is_archived');
  if (input.status !== undefined) changes.push('status');
  if (changes.length > 0) {
    await logActivity(orgId, leadId, LEAD_ACTIVITY_TYPES.UPDATED, 'Lead updated', { changes }, userId);
  }
  const read = await admin.from('leads_with_qualification').select(LEAD_COLUMNS)
    .eq('organization_id', orgId).eq('id', leadId).single();
  if (read.error || !read.data) throw AppError.internal('Lead updated but could not reload it');
  return mapLead(read.data as LeadRow);
}

// ---------------------------------------------------------------------------
// Delete lead (Owner/Admin only, enforced by caller + re-checked here). Hard
// delete; dependent activities/notes/qualifications cascade via FK ON DELETE
// CASCADE, so no persistent 'deleted' activity row is written (archival via
// is_archived is the way to preserve the timeline).
// ---------------------------------------------------------------------------
export async function deleteLead(orgId: string, leadId: string, role: CallerRole): Promise<{ leadId: string }> {
  if (!isAdmin(role)) throw AppError.forbidden('Only an Owner or Admin can delete leads', 'FORBIDDEN');
  const admin = getSupabaseAdmin();
  const { data, error } = await admin.from('leads').delete().eq('id', leadId).eq('organization_id', orgId).select('id');
  if (error) throw AppError.internal('Failed to delete lead');
  if (!data || data.length === 0) throw AppError.notFound('Lead not found');
  return { leadId };
}

// ---------------------------------------------------------------------------
// Activities (org- and lead-scoped).
// ---------------------------------------------------------------------------
export async function listActivities(orgId: string, leadId: string, page: number, pageSize: number) {
  const admin = getSupabaseAdmin();
  // Verify the lead belongs to the org first (service role bypasses RLS).
  const { data: lead } = await admin.from('leads').select('id').eq('id', leadId).eq('organization_id', orgId).maybeSingle();
  if (!lead) throw AppError.notFound('Lead not found');

  const offset = (page - 1) * pageSize;
  const { count, error: ce } = await admin.from('lead_activities').select('id', { count: 'exact', head: true }).eq('lead_id', leadId).eq('organization_id', orgId);
  if (ce) throw AppError.internal('Failed to count activities');
  const { data, error } = await admin
    .from('lead_activities')
    .select('id, organization_id, lead_id, activity_type, description, metadata, created_by, created_at')
    .eq('lead_id', leadId)
    .eq('organization_id', orgId)
    .order('created_at', { ascending: false })
    .range(offset, offset + pageSize - 1);
  if (error) throw AppError.internal('Failed to list activities');
  const total = count ?? 0;
  const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
  return {
    data: (data ?? []).map((r: ActivityRow) => mapActivity(r)),
    pagination: { page, pageSize, total, totalPages, hasMore: page < totalPages },
  };
}

// ---------------------------------------------------------------------------
// Notes (org- and lead-scoped). Create: any member. Update/delete: author or
// Owner/Admin (mirrors lead_notes RLS, enforced here because service role bypasses RLS).
// ---------------------------------------------------------------------------
export async function listNotes(orgId: string, leadId: string, page: number, pageSize: number) {
  const admin = getSupabaseAdmin();
  const { data: lead } = await admin.from('leads').select('id').eq('id', leadId).eq('organization_id', orgId).maybeSingle();
  if (!lead) throw AppError.notFound('Lead not found');

  const offset = (page - 1) * pageSize;
  const { count, error: ce } = await admin.from('lead_notes').select('id', { count: 'exact', head: true }).eq('lead_id', leadId).eq('organization_id', orgId);
  if (ce) throw AppError.internal('Failed to count notes');
  const { data, error } = await admin
    .from('lead_notes')
    .select('id, organization_id, lead_id, content, created_by, created_at, updated_at')
    .eq('lead_id', leadId)
    .eq('organization_id', orgId)
    .order('created_at', { ascending: false })
    .range(offset, offset + pageSize - 1);
  if (error) throw AppError.internal('Failed to list notes');
  const total = count ?? 0;
  const totalPages = total === 0 ? 0 : Math.ceil(total / pageSize);
  return {
    data: (data ?? []).map((r: NoteRow) => mapNote(r)),
    pagination: { page, pageSize, total, totalPages, hasMore: page < totalPages },
  };
}

export async function createNote(orgId: string, leadId: string, userId: string, content: string): Promise<LeadNoteResponse> {
  const admin = getSupabaseAdmin();
  const { data: lead } = await admin.from('leads').select('id').eq('id', leadId).eq('organization_id', orgId).maybeSingle();
  if (!lead) throw AppError.notFound('Lead not found');

  const { data, error } = await admin
    .from('lead_notes')
    .insert({ organization_id: orgId, lead_id: leadId, content, created_by: userId })
    .select('id, organization_id, lead_id, content, created_by, created_at, updated_at')
    .single();
  if (error || !data) {
    console.error('[leads] create note failed:');
    throw AppError.internal('Failed to add note');
  }
  await logActivity(orgId, leadId, LEAD_ACTIVITY_TYPES.NOTES_ADDED, 'Internal note added', { noteId: data.id }, userId);
  return mapNote(data as unknown as NoteRow);
}

/** Resolve a note and confirm it belongs to the org (service role bypasses RLS). */
async function getNoteInOrg(orgId: string, leadId: string, noteId: string): Promise<NoteRow> {
  const { data, error } = await getSupabaseAdmin()
    .from('lead_notes')
    .select('id, organization_id, lead_id, content, created_by, created_at, updated_at')
    .eq('id', noteId)
    .eq('lead_id', leadId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (error) throw AppError.internal('Failed to load note');
  if (!data) throw AppError.notFound('Note not found');
  return data as unknown as NoteRow;
}

export async function updateNote(orgId: string, leadId: string, noteId: string, role: CallerRole, userId: string, content: string): Promise<LeadNoteResponse> {
  const note = await getNoteInOrg(orgId, leadId, noteId);
  if (note.created_by !== userId && !isAdmin(role)) throw AppError.forbidden('Only the author or an Admin/Owner can edit this note', 'FORBIDDEN');
  const { data, error } = await getSupabaseAdmin()
    .from('lead_notes')
    .update({ content })
    .eq('id', noteId)
    .eq('organization_id', orgId)
    .select('id, organization_id, lead_id, content, created_by, created_at, updated_at')
    .single();
  if (error || !data) throw AppError.internal('Failed to update note');
  return mapNote(data as unknown as NoteRow);
}

export async function deleteNote(orgId: string, leadId: string, noteId: string, role: CallerRole, userId: string): Promise<{ leadId: string }> {
  const note = await getNoteInOrg(orgId, leadId, noteId);
  if (note.created_by !== userId && !isAdmin(role)) throw AppError.forbidden('Only the author or an Admin/Owner can delete this note', 'FORBIDDEN');
  const { data, error } = await getSupabaseAdmin().from('lead_notes').delete().eq('id', noteId).eq('organization_id', orgId).select('id');
  if (error) throw AppError.internal('Failed to delete note');
  if (!data || data.length === 0) throw AppError.notFound('Note not found');
  return { leadId };
}

// ---------------------------------------------------------------------------
// Public website intake (no auth). Resolve the org by a PUBLIC identifier
// (id or slug — never by membership), dedupe by org+email within 24h, and
// create a plain New lead with no assignment and no AI qualification.
// ---------------------------------------------------------------------------
export async function createPublicLead(input: PublicLeadIngestInput): Promise<void> {
  const { error } = await getSupabaseAdmin().rpc('submit_public_lead', { p_input: input });
  if (error) throw AppError.internal('Could not process submission');
}
