import { Router } from 'express';
import {
  CreateOrganizationSchema, ListOrganizationsQuerySchema, type ListOrganizationsQuery,
  GetOrganizationParamsSchema,
  ListMembersParamsSchema, ListMembersQuerySchema,
  InviteMemberSchema,
  UpdateMemberRoleSchema,
  MemberRoleUpdateParamsSchema,
} from '@ai-leadflow/shared';
import { requireAuth } from '../middleware/auth.js';
import { loadMembership, requireAdminOrOwner } from '../middleware/rbac.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../middleware/errors.js';
import * as orgsService from '../services/orgs.js';

export const orgRouter = Router();

// Create an organization (creator becomes Owner).
orgRouter.post(
  '/',
  requireAuth,
  validate({ body: CreateOrganizationSchema }),
  asyncHandler(async (req, res) => {
    const user = req.user!;
    const org = await orgsService.createOrganization(user.id, req.body);
    res.status(201).json(org);
  }),
);

// List organizations the current user is a member of.
orgRouter.get(
  '/',
  requireAuth,
  validate({ query: ListOrganizationsQuerySchema }),
  asyncHandler(async (req, res) => {
    const user = req.user!;
    const orgs = await orgsService.listOrganizations(user.id, req.query as ListOrganizationsQuery);
    res.json(orgs);
  }),
);

// Get organization details (requires membership).
orgRouter.get(
  '/:orgId',
  requireAuth,
  validate({ params: GetOrganizationParamsSchema }),
  loadMembership,
  asyncHandler(async (req, res) => {
    const org = await orgsService.getOrganization(req.params.orgId);
    res.json(org);
  }),
);

orgRouter.get('/:orgId/members/me', requireAuth, validate({params:ListMembersParamsSchema}), loadMembership,
  asyncHandler(async(req,res)=>{
    res.json(await orgsService.listMembers(req.membership!.organizationId,{limit:1,userIds:req.user!.id}));
  }),
);

// List members of an organization (any member may read).
orgRouter.get(
  '/:orgId/members',
  requireAuth,
  validate({ params: ListMembersParamsSchema, query: ListMembersQuerySchema }),
  loadMembership,
  asyncHandler(async (req, res) => {
    const members = await orgsService.listMembers(req.membership!.organizationId, req.query as ListOrganizationsQuery & {userIds?: string});
    res.json(members);
  }),
);

// Invite an existing user to the organization (Admin/Owner).
orgRouter.post(
  '/:orgId/invite',
  requireAuth,
  validate({ params: ListMembersParamsSchema, body: InviteMemberSchema }),
  loadMembership,
  requireAdminOrOwner,
  asyncHandler(async (req, res) => {
    const result = await orgsService.inviteMember(req.membership!.organizationId, req.user!.id, req.membership!.id, req.body);
    res.status(201).json(result);
  }),
);

// Update a member's role. Owner can manage Owner/Admin/Sales Rep roles; Admin
// can change Admin<->Sales Rep but cannot create/demote Owners (privilege
// guard). Last Owner cannot be demoted (enforced in the database).
orgRouter.patch(
  '/:orgId/members/:userId/role',
  requireAuth,
  validate({ params: MemberRoleUpdateParamsSchema, body: UpdateMemberRoleSchema }),
  loadMembership,
  requireAdminOrOwner,
  asyncHandler(async (req, res) => {
    const result = await orgsService.updateMemberRole(
      req.membership!.organizationId, req.user!.id, req.params.userId, req.body.role,
    );
    res.json(result);
  }),
);