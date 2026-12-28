import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { loadMembership, requireAdminOrOwner } from '../middleware/rbac.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../middleware/errors.js';
import * as approvals from '../services/approvals.js';
import {
  OrgIdParamsSchema,
  OrgApprovalParamsSchema,
  ListApprovalsQuerySchema,
  ApproveApprovalRequestSchema,
  RejectApprovalRequestSchema,
  EditApprovalRequestSchema,
} from '@ai-leadflow/shared';

export const approvalsRouter = Router();

// List approvals for an organization (filter by status/lead, paginate, sort).
approvalsRouter.get(
  '/:orgId',
  requireAuth,
  validate({ params: OrgIdParamsSchema, query: ListApprovalsQuerySchema }),
  loadMembership,
  asyncHandler(async (req, res) => {
    const q = req.query as unknown as { status?: string; leadId?: string; page: number; pageSize: number; sortBy: string; sortOrder: 'asc' | 'desc' };
    const result = await approvals.listApprovals(req.params.orgId, q);
    const json=JSON.stringify(result);
    if(new TextEncoder().encode(json).length>65536){
      res.status(413).json({error:{code:'PAGE_TOO_LARGE',message:'Request a smaller approval page.'}});
      return;
    }
    res.type('json').send(json);
  }),
);

// Approval detail (with associated lead, draft and history).
approvalsRouter.get(
  '/:orgId/:approvalId',
  requireAuth,
  validate({ params: OrgApprovalParamsSchema }),
  loadMembership,
  asyncHandler(async (req, res) => {
    const result = await approvals.getApproval(req.params.orgId, req.params.approvalId);
    res.json(result);
  }),
);

// Edit a pending draft before approval (re-syncs the approval content hash).
approvalsRouter.patch(
  '/:orgId/:approvalId',
  requireAuth,
  validate({ params: OrgApprovalParamsSchema, body: EditApprovalRequestSchema }),
  loadMembership,
  asyncHandler(async (req, res) => {
    const result = await approvals.editApproval(
      req.params.orgId, req.params.approvalId, req.user!.id, req.membership!.role, req.body,
    );
    res.json(result);
  }),
);

// Approve (Admin/Owner only). Authorizes future execution (Phase 5) — does NOT send.
approvalsRouter.post(
  '/:orgId/:approvalId/approve',
  requireAuth,
  validate({ params: OrgApprovalParamsSchema, body: ApproveApprovalRequestSchema }),
  loadMembership,
  requireAdminOrOwner,
  asyncHandler(async (req, res) => {
    const result = await approvals.approveApproval(
      req.params.orgId, req.params.approvalId, req.user!.id, req.membership!.role,
      req.body.expectedVersion, req.body.notes,
    );
    res.json(result);
  }),
);

// Reject (any org member). A rejected draft can never be treated as approved.
approvalsRouter.post(
  '/:orgId/:approvalId/reject',
  requireAuth,
  validate({ params: OrgApprovalParamsSchema, body: RejectApprovalRequestSchema }),
  loadMembership,
  asyncHandler(async (req, res) => {
    const result = await approvals.rejectApproval(
      req.params.orgId, req.params.approvalId, req.user!.id, req.membership!.role,
      req.body.expectedVersion, req.body.reason,
    );
    res.json(result);
  }),
);

approvalsRouter.post('/:orgId/:approvalId/revoke', requireAuth, validate({params:OrgApprovalParamsSchema}),
  loadMembership,requireAdminOrOwner,asyncHandler(async(req,res)=>{
    res.json(await approvals.revokeApproval(req.membership!.organizationId,req.params.approvalId,req.user!.id));
  }));
