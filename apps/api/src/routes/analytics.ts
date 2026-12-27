import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { loadMembership } from '../middleware/rbac.js';
import { validate } from '../middleware/validate.js';
import { asyncHandler } from '../middleware/errors.js';
import * as automation from '../services/automation.js';
import { AnalyticsQuerySchema } from '@ai-leadflow/shared';

export const analyticsRouter = Router();

/**
 * GET /api/analytics/overview?from&to  (any org member).
 *
 * The organization is resolved from the x-organization-id header (or the user's
 * default org) and ENFORCED by loadMembership (403 for non-members). The RPC is
 * ALWAYS called with the caller's MEMBERSHIP organization id — never a
 * client-supplied org — so the aggregation cannot read another tenant. The RPC
 * (migration 0008) returns real, organization-scoped, date-range aggregates over
 * leads / lead_qualifications / approval_queue.
 */
analyticsRouter.get(
  '/overview',
  requireAuth,
  validate({ query: AnalyticsQuerySchema }),
  loadMembership,
  asyncHandler(async (req, res) => {
    const orgId = req.membership!.organizationId;
    const q = req.query as { from?: string; to?: string };
    const data = await automation.getAnalyticsOverview(orgId, q.from, q.to);
    res.json(data);
  }),
);
