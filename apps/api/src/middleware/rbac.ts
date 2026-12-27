import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { getSupabaseAdmin } from '../db/supabase.js';
import { AppError } from './errors.js';
import type { UserRole } from '@ai-leadflow/shared';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      membership?: {
        id: string;
        organizationId: string;
        userId: string;
        role: UserRole;
        joinedAt: string;
      };
    }
  }
}

export interface OrgMembership {
  id: string;
  organizationId: string;
  userId: string;
  role: UserRole;
  joinedAt: string;
}

/** Resolves the organization id from `:orgId` route param or `X-Organization-Id` header. */
export function resolveOrgId(req: Request): string {
  const param = req.params.orgId ?? (req.headers['x-organization-id'] as string | undefined);
  if (!param) {
    throw AppError.badRequest('Missing organization context (provide :orgId or X-Organization-Id)', 'MISSING_ORG');
  }
  return param;
}

/**
 * Loads the current user's membership in the target organization and attaches
 * it to `req.membership`. Returns 404 if the org doesn't exist or 403 if the
 * user is not a member. Must run after `requireAuth`. Calls `next()` on success.
 */
export async function loadMembership(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    if (!req.user) {
      throw AppError.unauthorized();
    }
    const orgId = resolveOrgId(req);

    const { data: membership, error } = await getSupabaseAdmin()
      .from('organization_members')
      .select('id, organization_id, user_id, role, joined_at')
      .eq('organization_id', orgId)
      .eq('user_id', req.user.id)
      .maybeSingle();

    if (error) throw AppError.internal('Failed to load membership');
    if (!membership) {
      const { data: org } = await getSupabaseAdmin()
        .from('organizations')
        .select('id')
        .eq('id', orgId)
        .maybeSingle();

      if (!org) throw AppError.notFound('Organization not found');
      throw AppError.forbidden('You are not a member of this organization');
    }

    req.membership = {
      id: membership.id,
      organizationId: membership.organization_id,
      userId: membership.user_id,
      role: membership.role as UserRole,
      joinedAt: membership.joined_at,
    };
    next();
  } catch (err) {
    next(err);
  }
}

const roleIsAtLeast = (role: UserRole, min: UserRole): boolean => {
  const rank: Record<UserRole, number> = {
    'Sales Representative': 1,
    Admin: 2,
    Owner: 3,
  };
  return rank[role] >= rank[min];
};

/** Requires the user to be an organization member (403 otherwise). */
export const requireOrgMember: RequestHandler = (req, _res, next) => {
  if (!req.membership) {
    throw AppError.forbidden('Membership not loaded');
  }
  next();
};

/** Requires the user's role in the org to be one of `roles`. */
export const requireOrgRole = (...roles: UserRole[]): RequestHandler => {
  return (req, _res, next) => {
    if (!req.membership) {
      throw AppError.forbidden('Membership not loaded');
    }
    if (!roles.includes(req.membership.role)) {
      throw AppError.forbidden(`Requires role: ${roles.join(' or ')}`);
    }
    next();
  };
};

/** Requires Admin or Owner. */
export const requireAdminOrOwner: RequestHandler = requireOrgRole('Admin', 'Owner');

/** Requires Owner. */
export const requireOwner: RequestHandler = requireOrgRole('Owner');

/** Requires Admin, Owner, or (optionally) Sales Rep for read-type actions. */
export const requireOrgMemberOrAdmin: RequestHandler = requireOrgRole(
  'Sales Representative',
  'Admin',
  'Owner',
);

export { roleIsAtLeast };