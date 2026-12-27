import { MemberMutationResponseSchema } from '@ai-leadflow/shared';
import { getSupabaseAdmin } from '../db/supabase.js';
import { AppError } from '../middleware/errors.js';
import type { UserRole, OrganizationResponse, OrganizationMemberResponse } from '@ai-leadflow/shared';

export interface OrgRow {
  id: string;
  name: string;
  slug: string;
  created_at: string;
  updated_at: string;
}

export interface MembershipRow {
  id: string;
  organization_id: string;
  user_id: string;
  role: UserRole;
  joined_at: string;
  created_at: string;
  updated_at: string;
}

function mapOrganization(row: OrgRow): OrganizationResponse {
  return { id: row.id, name: row.name, slug: row.slug, createdAt: row.created_at, updatedAt: row.updated_at };
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Creates an organization and adds the creator as its Owner in a single
 * transaction-equivalent flow (both inserts; if the member insert fails the
 * org creation is rolled back via a compensating delete).
 */
export async function createOrganization(
  userId: string,
  input: { name: string; slug?: string },
): Promise<OrganizationResponse> {
  const admin = getSupabaseAdmin();
  const slug = input.slug?.trim() || slugify(input.name) || `org-${userId.slice(0, 8)}`;

  // Ensure slug uniqueness; suffix if taken.
  const { data: existing } = await admin.from('organizations').select('id').eq('slug', slug).maybeSingle();
  const finalSlug = existing ? `${slug}-${userId.slice(0, 6)}` : slug;

  const { data: org, error: orgError } = await admin
    .from('organizations')
    .insert({ name: input.name, slug: finalSlug })
    .select('id, name, slug, created_at, updated_at')
    .single();

  if (orgError || !org) {
    // Log details server-side; do not leak internal DB/Supabase errors to clients.
    console.error('[orgs] create organization failed:');
    throw AppError.conflict('Could not create organization', 'ORG_CREATE_FAILED');
  }

  const { error: memberError } = await admin.from('organization_members').insert({
    organization_id: org.id,
    user_id: userId,
    role: 'Owner',
  });

  if (memberError) {
    // Compensate: delete the orphaned org so we don't leave a half-created org.
    await admin.from('organizations').delete().eq('id', org.id);
    throw AppError.internal('Failed to add owner as organization member', 'ORG_MEMBER_FAILED');
  }

  return mapOrganization(org);
}

export async function listOrganizations(
  userId: string,
  opts: { limit?: number; offset?: number } = {},
): Promise<OrganizationResponse[]> {
  const limit = opts.limit ?? 50;
  const offset = opts.offset ?? 0;

  const { data, error } = await getSupabaseAdmin()
    .from('organization_members')
    .select('organizations(id, name, slug, created_at, updated_at)')
    .eq('user_id', userId)
    .order('organization_id', { ascending: true })
    .range(offset, offset + limit - 1);

  if (error) throw AppError.internal('Failed to list organizations');
  return (data ?? [])
    .map((row) => row.organizations as unknown as OrgRow)
    .filter(Boolean).map(mapOrganization);
}

export async function getOrganization(orgId: string): Promise<OrganizationResponse> {
  const { data, error } = await getSupabaseAdmin()
    .from('organizations')
    .select('id, name, slug, created_at, updated_at')
    .eq('id', orgId)
    .maybeSingle();

  if (error) throw AppError.internal('Failed to fetch organization');
  if (!data) throw AppError.notFound('Organization not found');
  return mapOrganization(data);
}

export async function listMembers(orgId: string, {limit = 50, offset = 0, userIds: memberFilter}: {limit?: number; offset?: number; userIds?: string} = {}) {
  const query=getSupabaseAdmin()
    .from('organization_members')
    .select('id, organization_id, user_id, role, joined_at, created_at, updated_at', { count: 'exact' })
    .eq('organization_id', orgId);
  if(memberFilter) query.in('user_id', memberFilter.split(','));
  const { data: members, error: membersError, count } = await query
    .order('joined_at', { ascending: true }).order('id', { ascending: true })
    .range(offset, offset + limit - 1);

  if (membersError) throw AppError.internal('Failed to list members');

  const rows = (members ?? []) as MembershipRow[];
  if (count == null) throw AppError.internal('Failed to count members');
  const total = count;
  const pagination = { total, limit, offset, hasMore: offset + rows.length < total };
  if (rows.length === 0) return { data: [], pagination };

  const userIds = rows.map((m) => m.user_id);
  const { data: profiles, error: profilesError } = await getSupabaseAdmin()
    .from('user_profiles')
    .select('id, display_name, avatar_url')
    .in('id', userIds);

  if (profilesError) throw AppError.internal('Failed to load member profiles');

  const profileMap = new Map<string, { displayName?: string; avatarUrl?: string }>(
    (profiles ?? []).map((p) => [
      p.id,
      { displayName: p.display_name ?? undefined, avatarUrl: p.avatar_url ?? undefined },
    ]),
  );

  const data: OrganizationMemberResponse[] = rows.map((m) => ({
    id: m.id, organizationId: m.organization_id, userId: m.user_id, role: m.role,
    joinedAt: m.joined_at, createdAt: m.created_at, updatedAt: m.updated_at,
    user: {
      id: m.user_id,
      fullName: profileMap.get(m.user_id)?.displayName,
      avatarUrl: profileMap.get(m.user_id)?.avatarUrl,
    },
  }));
  return { data, pagination };
}

/** Existing accounts only. All authorization and lookup happens inside the RPC. */
export async function inviteMember(
  orgId: string, actorId: string, membershipId: string,
  input: { email: string; role: 'Admin' | 'Sales Representative' },
): Promise<{ userId: string; role: UserRole }> {
  const {data,error} = await getSupabaseAdmin().rpc('invite_member', {
    p_org: orgId, p_actor: actorId, p_membership: membershipId, p_email: input.email, p_role: input.role,
  });
  if (error) throw AppError.internal('Failed to invite member');
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    switch(data.error) {
      case 'FORBIDDEN': throw AppError.forbidden('Invitation permission changed');
      case 'NOT_FOUND': throw AppError.notFound('No matching registered account');
      case 'ALREADY_MEMBER': throw AppError.conflict('User is already a member of this organization', 'ALREADY_MEMBER');
      case 'INVALID_ROLE': throw AppError.badRequest('Invalid invitation role');
    }
  }
  const result = MemberMutationResponseSchema.safeParse(data);
  if (!result.success || result.data.role !== input.role) throw AppError.internal('Failed to invite member');
  return result.data;
}

export async function updateMemberRole(
  orgId: string, actorId: string, userId: string, newRole: UserRole,
): Promise<{ userId: string; role: UserRole }> {
  const { data, error } = await getSupabaseAdmin().rpc('change_member_role', {
    p_org: orgId, p_actor: actorId, p_target: userId, p_role: newRole,
  });
  if (error) throw AppError.internal('Failed to update member role');
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    switch (data.error) {
      case 'FORBIDDEN': throw AppError.forbidden('Insufficient permission to change this role');
      case 'NOT_FOUND': throw AppError.notFound('Member not found in organization');
      case 'LAST_OWNER': throw AppError.conflict('Cannot demote the last Owner of the organization', 'LAST_OWNER');
      case 'INVALID_ROLE': throw AppError.badRequest('Invalid role');
    }
  }
  const result = MemberMutationResponseSchema.safeParse(data);
  if (!result.success) throw AppError.internal('Failed to update member role');
  return result.data;
}
